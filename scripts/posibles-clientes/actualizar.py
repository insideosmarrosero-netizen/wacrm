"""Actualiza Posibles clientes con las listas públicas de la Superintendencia
de Compañías y, para personas naturales y cooperativas, del SRI y de la Superintendencia
de Economía Popular y Solidaria (SEPS). Lo ejecuta cada semana .github/workflows/posibles-clientes.yml.

  python actualizar.py --revisar empresas.csv   solo escribe la lista filtrada
  python actualizar.py                          la envía al CRM

Para enviar usa CRM_URL y CRM_API_KEY (clave con el permiso prospects:write).
Detalle en docs/posibles-clientes.md.
"""

import argparse
import base64
import csv
import datetime
import io
import json
import os
import re
import ssl
import sys
import tempfile
import urllib.request
import zipfile

import openpyxl

DIRECTORIO = "https://mercadodevalores.supercias.gob.ec/reportes/excel/directorio_companias.xlsx"
RANKING = "https://appscvsmovil.supercias.gob.ec/ranking/recursos/bi_ranking.csv"
SRI = {
    "AZUAY": "https://descargas.sri.gob.ec/download/datosAbiertos/SRI_RUC_Azuay.zip",
    "CAÑAR": "https://descargas.sri.gob.ec/download/datosAbiertos/SRI_RUC_Ca%C3%B1ar.zip",
    "MORONA SANTIAGO": "https://descargas.sri.gob.ec/download/datosAbiertos/SRI_RUC_Morona_Santiago.zip",
    "LOJA": "https://descargas.sri.gob.ec/download/datosAbiertos/SRI_RUC_Loja.zip",
    "EL ORO": "https://descargas.sri.gob.ec/download/datosAbiertos/SRI_RUC_El_Oro.zip",
}
# La página pública de la SEPS que ofrece "Descargar catastro Eps".
SEPS = "https://servicios.seps.gob.ec/gosnf-internet/paginas/consultarOrganizaciones.jsf"
CIIU = "https://appscvsmovil.supercias.gob.ec/ranking/recursos/bi_ciiu.csv"

# Zona de trabajo: provincia -> cantones (None = toda la provincia).
ZONA = {
    "AZUAY": None,
    "CAÑAR": None,
    "MORONA SANTIAGO": None,
    "LOJA": None,
    "EL ORO": {"MACHALA"},
}
MIN_TRABAJADORES = 10
# Personas naturales: el SRI no publica cuántos trabajadores tienen. Entran las
# obligadas a llevar contabilidad con este número de locales abiertos, o las
# que son contribuyentes especiales.
MIN_LOCALES = 2
LOTE = 200
# Con menos empresas que esto, la fuente cambió o llegó incompleta: no se envía nada.
MINIMO_ESPERADO = 500


def abrir(pedido, espera):
    """Para las fuentes públicas. El servidor del ranking solo acepta cifrados
    antiguos que Python excluye; el certificado se sigue verificando."""
    contexto = ssl.create_default_context()
    contexto.set_ciphers("DEFAULT")
    return urllib.request.urlopen(pedido, timeout=espera, context=contexto)


def bajar(url, carpeta):
    destino = os.path.join(carpeta, url.rsplit("/", 1)[1])
    print("Bajando", url)
    with abrir(url, 300) as r, open(destino, "wb") as f:
        while bloque := r.read(1 << 20):
            f.write(bloque)
    return destino


def bajar_seps(carpeta):
    """El enlace de descarga, con su usuario público, se lee de la propia página."""
    with abrir(SEPS, 60) as r:
        pagina = r.read().decode("utf-8", "replace")
    enlace = re.search(r"https://([^\s\"'@/]+)@([^\s\"']+\.xlsx)", pagina)
    if not enlace:
        raise ValueError("la página ya no muestra el enlace del catastro")
    permiso = base64.b64encode(enlace[1].encode()).decode()
    pedido = urllib.request.Request("https://" + enlace[2], headers={"Authorization": f"Basic {permiso}"})
    destino = os.path.join(carpeta, "seps.xlsx")
    print("Bajando el catastro de la SEPS")
    with abrir(pedido, 300) as r, open(destino, "wb") as f:
        f.write(r.read())
    return destino


def limpio(v):
    return " ".join(str(v).split()) if v is not None else ""


def leer_directorio(ruta):
    """Compañías de la zona: (activas por expediente, cerradas)."""
    hoja = openpyxl.load_workbook(ruta, read_only=True).worksheets[0]
    hoja.reset_dimensions()  # el archivo declara mal su tamaño
    columnas, activas, cerradas = None, {}, []
    for fila in hoja.iter_rows(values_only=True):
        if columnas is None:
            if "RUC" in fila and "EXPEDIENTE" in fila:
                columnas = {limpio(c): i for i, c in enumerate(fila)}
            continue
        x = {c: limpio(fila[i]) if i < len(fila) else "" for c, i in columnas.items()}
        if x["PROVINCIA"] not in ZONA:
            continue
        cantones = ZONA[x["PROVINCIA"]]
        if cantones and x["CANTÓN"] not in cantones:
            continue
        if x["SITUACIÓN LEGAL"] == "ACTIVA":
            activas[x["EXPEDIENTE"]] = x
        elif x["RUC"]:
            cerradas.append({"ruc": x["RUC"], "status": x["SITUACIÓN LEGAL"]})
    if columnas is None:
        sys.exit("El directorio ya no tiene las columnas RUC y EXPEDIENTE.")
    return activas, cerradas


def leer_trabajadores(ruta, expedientes):
    """Último número de trabajadores declarado, de los dos últimos años."""
    desde = datetime.date.today().year - 2
    ultimo = {}
    with open(ruta, encoding="utf-8", errors="replace", newline="") as f:
        for x in csv.DictReader(f):
            if x["expediente"] not in expedientes or not x["n_empleados"]:
                continue
            anio, n = int(x["anio"]), int(float(x["n_empleados"]))
            if anio >= desde and n > 0 and anio > ultimo.get(x["expediente"], (0, 0))[0]:
                ultimo[x["expediente"]] = (anio, n)
    return ultimo


def leer_actividades(ruta):
    with open(ruta, encoding="utf-8", errors="replace", newline="") as f:
        return {x["ciiu"].strip(): limpio(x["descripcion"]) for x in csv.DictReader(f)}


def armar(activas, trabajadores, actividades):
    lista = []
    for expediente, x in activas.items():
        anio, n = trabajadores.get(expediente, (0, 0))
        if n < MIN_TRABAJADORES or not x["RUC"]:
            continue
        calle = " ".join(p for p in (x["CALLE"], x["NÚMERO"]) if p)
        if x["INTERSECCIÓN"]:
            calle += f" y {x['INTERSECCIÓN']}"
        lista.append(
            {
                "ruc": x["RUC"],
                "name": x["NOMBRE"],
                "expediente": expediente,
                "city": x["CANTÓN"],
                "province": x["PROVINCIA"],
                "address": ", ".join(p for p in (calle, x["BARRIO"]) if p),
                "phone": x["TELÉFONO"],
                "representative": x["REPRESENTANTE"],
                "representative_role": x["CARGO"],
                "ciiu": x["CIIU NIVEL 6"],
                "activity": actividades.get(x["CIIU NIVEL 6"], ""),
                "workers": n,
                "workers_year": anio,
                "entity": "compania",
                "establishments": None,
            }
        )
    return sorted(lista, key=lambda e: -e["workers"])


def leer_sri(ruta, provincia):
    """Personas naturales y cooperativas de una provincia: (lista, cerradas)."""
    cantones = ZONA[provincia]
    vistos, cerradas = {}, {}
    with zipfile.ZipFile(ruta) as z, z.open(z.namelist()[0]) as crudo:
        texto = io.TextIOWrapper(crudo, encoding="utf-8", errors="replace")
        for x in csv.DictReader(texto, delimiter="|", quoting=csv.QUOTE_NONE):
            persona = x["TIPO_CONTRIBUYENTE"] == "PERSONA NATURAL"
            if persona and x["OBLIGADO"] != "S":
                continue
            nombre = limpio(x["RAZON_SOCIAL"].replace('"', " "))
            if not persona and (not re.search(r"\bCOOPERATIVA\b", nombre) or "LIQUIDACI" in nombre):
                continue
            ruc = x["NUMERO_RUC"]
            if x["ESTADO_CONTRIBUYENTE"] != "ACTIVO":
                cerradas[ruc] = {"ruc": ruc, "status": f"{x['ESTADO_CONTRIBUYENTE']} EN EL SRI"}
                continue
            if x["ESTADO_ESTABLECIMIENTO"] != "ABI" or x["DESCRIPCION_PROVINCIA_EST"] != provincia:
                continue
            if cantones and x["DESCRIPCION_CANTON_EST"] not in cantones:
                continue
            e = vistos.get(ruc)
            if e:
                e["establishments"] += 1
                continue
            comercial = limpio(x["NOMBRE_FANTASIA_COMERCIAL"].replace('"', " "))
            vistos[ruc] = {
                "ruc": ruc,
                "name": f"{nombre} ({comercial})" if comercial and comercial != nombre else nombre,
                "expediente": None,
                "city": x["DESCRIPCION_CANTON_EST"],
                "province": provincia,
                "address": f"PARROQUIA {x['DESCRIPCION_PARROQUIA_EST']}" if x["DESCRIPCION_PARROQUIA_EST"] else "",
                "phone": None,
                "representative": None,
                "representative_role": None,
                "ciiu": x["CODIGO_CIIU"],
                "activity": limpio(x["ACTIVIDAD_ECONOMICA"].replace('"', " ")),
                "workers": None,
                "workers_year": None,
                "entity": "persona" if persona else "cooperativa",
                "establishments": 1,
                "especial": x["ESPECIAL"] == "S",
            }
    lista = []
    for e in vistos.values():
        especial = e.pop("especial")
        if e["entity"] == "cooperativa" or especial or e["establishments"] >= MIN_LOCALES:
            lista.append(e)
    return lista, list(cerradas.values())


def leer_seps(ruta):
    """Cooperativas no financieras de la zona: (activas, cerradas), por RUC."""
    hoja = openpyxl.load_workbook(ruta, read_only=True).worksheets[0]
    hoja.reset_dimensions()
    filas = hoja.iter_rows(values_only=True)
    titulos = next((f for f in filas if f and f[0] == "RUC"), None)
    if not titulos:
        raise ValueError("el catastro cambió de formato")
    activas, cerradas = {}, {}
    for f in filas:
        x = dict(zip(titulos, f))
        ruc, provincia, canton = limpio(x["RUC"]), limpio(x["PROVINCIA"]), limpio(x["CANTON"])
        if limpio(x["TIPO ORGANIZACION"]) != "COOPERATIVA" or provincia not in ZONA:
            continue
        estado = limpio(x["ESTADO JURIDICO"])
        if estado != "ACTIVA":
            cerradas[ruc] = {"ruc": ruc, "status": f"{estado} EN LA SEPS"}
            continue
        if ZONA[provincia] and canton not in ZONA[provincia]:
            continue
        clase = " ".join(filter(None, (limpio(x["GRUPO ORGANIZACION"]), limpio(x["CLASE ORGANIZACION"]))))
        gerente = limpio(x["NOMBRE GERENTE"])
        activas[ruc] = {
            "ruc": ruc,
            "name": limpio(x["RAZON SOCIAL"]),
            "expediente": None,
            "city": canton,
            "province": provincia,
            "address": limpio(x["DIRECCION"]),
            "phone": limpio(x["TELEFONO"]) or None,
            "representative": gerente or None,
            "representative_role": "GERENTE" if gerente else None,
            "ciiu": "H49" if "TRANSPORTE" in clase else None,
            "activity": f"COOPERATIVA DE {clase}",
            "workers": None,
            "workers_year": None,
            "entity": "cooperativa",
            "establishments": None,
        }
    return activas, cerradas


def sumar_seps(del_sri, activas, cerradas):
    """La SEPS manda en contacto y situación; el SRI, en actividad y locales."""
    for ruc in cerradas:
        del_sri.pop(ruc, None)
    for ruc, e in activas.items():
        sri = del_sri.get(ruc, {})
        del_sri[ruc] = {**e, **{k: sri[k] for k in ("ciiu", "activity", "establishments") if sri.get(k)}}


def enviar(datos):
    pedido = urllib.request.Request(
        os.environ["CRM_URL"].rstrip("/") + "/api/v1/prospects/sync",
        data=json.dumps(datos).encode(),
        headers={"Authorization": "Bearer " + os.environ["CRM_API_KEY"], "Content-Type": "application/json"},
    )
    with urllib.request.urlopen(pedido, timeout=120) as r:
        return json.load(r)["data"]


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--revisar", metavar="CSV", help="escribe la lista y no envía nada")
    p.add_argument("--carpeta", help="usa archivos ya bajados")
    a = p.parse_args()
    with tempfile.TemporaryDirectory() as tmp:
        ruta = (lambda u: os.path.join(a.carpeta, u.rsplit("/", 1)[1])) if a.carpeta else (lambda u: bajar(u, tmp))
        activas, cerradas = leer_directorio(ruta(DIRECTORIO))
        lista = armar(activas, leer_trabajadores(ruta(RANKING), activas), leer_actividades(ruta(CIIU)))
        del_sri, provincias_vacias = {}, []
        for provincia, url in SRI.items():
            parte, fuera = leer_sri(ruta(url), provincia)
            if not parte:
                provincias_vacias.append(provincia)
            cerradas += fuera
            for e in parte:
                del_sri.setdefault(e["ruc"], e)
        try:
            catastro = os.path.join(a.carpeta, "seps.xlsx") if a.carpeta else bajar_seps(tmp)
            coop, coop_cerradas = leer_seps(catastro)
            sumar_seps(del_sri, coop, coop_cerradas)
            cerradas += coop_cerradas.values()
        except (OSError, ValueError, KeyError) as e:
            # Sin la SEPS faltan teléfonos, pero lo demás sigue siendo válido.
            print(f"::warning::No se pudo leer el catastro de la SEPS: {e}")
    if provincias_vacias:
        sys.exit(f"El SRI llegó vacío para {', '.join(provincias_vacias)}. No se envió nada.")
    # Si una de las fuentes la da por cerrada, no entra.
    for e in cerradas:
        del_sri.pop(e["ruc"], None)
    companias = {e["ruc"] for e in lista}
    personas = sum(e["entity"] == "persona" for e in del_sri.values())
    print(f"{personas} personas naturales y {len(del_sri) - personas} cooperativas")
    print(f"{len(activas)} compañías activas en la zona, {len(lista)} con {MIN_TRABAJADORES} o más trabajadores")
    if len(lista) < MINIMO_ESPERADO:
        sys.exit("Son muy pocas: la fuente pudo cambiar. No se envió nada.")
    lista += [e for e in del_sri.values() if e["ruc"] not in companias]
    if a.revisar:
        with open(a.revisar, "w", encoding="utf-8-sig", newline="") as f:
            w = csv.DictWriter(f, lista[0].keys())
            w.writeheader()
            w.writerows(lista)
        return
    total = {}
    lotes = [{"companies": lista[i : i + LOTE]} for i in range(0, len(lista), LOTE)]
    lotes += [{"closed": cerradas[i : i + LOTE]} for i in range(0, len(cerradas), LOTE)]
    for lote in lotes:
        for k, v in enviar(lote).items():
            total[k] = total.get(k, 0) + v
    print("Resultado:", total)


if __name__ == "__main__":
    main()
