"""Actualiza Posibles clientes con las listas públicas de la Superintendencia
de Compañías. Lo ejecuta cada semana .github/workflows/posibles-clientes.yml.

  python actualizar.py --revisar empresas.csv   solo escribe la lista filtrada
  python actualizar.py                          la envía al CRM

Para enviar usa CRM_URL y CRM_API_KEY (clave con el permiso prospects:write).
Detalle en docs/posibles-clientes.md.
"""

import argparse
import csv
import datetime
import json
import os
import sys
import tempfile
import urllib.request

import openpyxl

DIRECTORIO = "https://mercadodevalores.supercias.gob.ec/reportes/excel/directorio_companias.xlsx"
RANKING = "https://appscvsmovil.supercias.gob.ec/ranking/recursos/bi_ranking.csv"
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
LOTE = 200
# Con menos empresas que esto, la fuente cambió o llegó incompleta: no se envía nada.
MINIMO_ESPERADO = 500


def bajar(url, carpeta):
    destino = os.path.join(carpeta, url.rsplit("/", 1)[1])
    print("Bajando", url)
    with urllib.request.urlopen(url, timeout=300) as r, open(destino, "wb") as f:
        while bloque := r.read(1 << 20):
            f.write(bloque)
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
            }
        )
    return sorted(lista, key=lambda e: -e["workers"])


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
    print(f"{len(activas)} compañías activas en la zona, {len(lista)} con {MIN_TRABAJADORES} o más trabajadores")
    if len(lista) < MINIMO_ESPERADO:
        sys.exit("Son muy pocas: la fuente pudo cambiar. No se envió nada.")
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
