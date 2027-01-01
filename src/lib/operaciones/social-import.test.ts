import { describe, expect, it } from "vitest";
import { parseImport, planKey, postKey } from "./social-import";

const image = "data:image/jpeg;base64,/9j/";
const parse = (v: unknown) => parseImport(JSON.stringify(v));

describe("calendar file", () => {
  it("separates the images from the fields", () => {
    expect(parse({ publicaciones: [{ format: "carousel", caption: "Hola", imagenes: [image, image] }], campanas: [{ service: "workcare", imagenes: [image] }] })).toEqual({
      ok: true,
      file: {
        posts: [{ fields: { format: "carousel", caption: "Hola" }, images: [image, image], cover: null }],
        plans: [{ fields: { service: "workcare" }, images: [image], cover: null }],
      },
    });
  });

  it.each([null, [], {}, { publicaciones: "x" }, { publicaciones: [null] }, { publicaciones: [{ imagenes: [] }] }, { publicaciones: [{ imagenes: ["https://x.test/a.jpg"] }] }])(
    "rejects %j",
    (v) => expect(parse(v).ok).toBe(false),
  );

  it("takes a reel with its cover and without the video", () => {
    expect(parse({ publicaciones: [{ format: "reel", caption: "Hola", portada: image }] })).toMatchObject({ ok: true, file: { posts: [{ images: [], cover: image }] } });
    expect(parse({ publicaciones: [{ format: "reel", portada: "data:image/png;base64,x" }] }).ok).toBe(false);
    expect(parse({ publicaciones: [{ format: "post", portada: image, imagenes: [image] }] }).ok).toBe(false);
  });

  it("rejects what is not JSON and files that are too long", () => {
    expect(parseImport("hola").ok).toBe(false);
    expect(parse({ publicaciones: Array(26).fill({ imagenes: [image] }) })).toMatchObject({ error: expect.stringContaining("25") });
  });

  it("recognises what was already loaded", () => {
    expect(postKey({ publish_at: "2027-01-19T15:00:00+00:00", caption: "Hola" })).toBe(postKey({ publish_at: "2027-01-19T10:00:00-05:00", caption: "Hola " }));
    expect(planKey({ starts_on: "2027-02-01", service: "workcare", variant: "A" })).not.toBe(planKey({ starts_on: "2027-02-01", service: "workcare", variant: "B" }));
  });
});
