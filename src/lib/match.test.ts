import { describe, expect, it } from "vitest";
import { parseCodes, stem, matchFiles, folderIdFrom } from "./match";

describe("parseCodes", () => {
  it("splits on lines, commas and spaces, drops blanks and duplicates", () => {
    expect(parseCodes("KIM00003\nKIM00004, KIM00003  DSC_1.JPG\n\n")).toEqual(["kim00003", "kim00004", "dsc_1"]);
  });
  it("strips the extension so a typed .JPG still finds the RAW", () => {
    expect(parseCodes("DSCF6006.JPG")).toEqual(["dscf6006"]);
  });
});

describe("stem", () => {
  it("lowercases and drops only the last extension", () => {
    expect(stem("KIM00003.CR2")).toBe("kim00003");
    expect(stem("a.b.jpg")).toBe("a.b");
  });
});

describe("matchFiles", () => {
  const files = ["KIM00003.JPG", "KIM00003.CR2", "KIM00004.CR3", "COGL0411.NEF", "other.txt"];

  it("finds every extension for a code when no format is chosen", () => {
    const r = matchFiles(["kim00003"], files, { ext: "all", last4: false });
    expect(r.matched).toEqual(["KIM00003.JPG", "KIM00003.CR2"]);
    expect(r.missing).toEqual([]);
  });

  it("limits to the chosen extension group", () => {
    const r = matchFiles(["kim00003", "kim00004"], files, { ext: "raw", last4: false });
    expect(r.matched).toEqual(["KIM00003.CR2", "KIM00004.CR3"]);
  });

  it("reports codes with no file", () => {
    const r = matchFiles(["kim00099"], files, { ext: "all", last4: false });
    expect(r.missing).toEqual(["kim00099"]);
  });

  it("matches on the last four characters when asked", () => {
    const r = matchFiles(["cogm0411"], files, { ext: "all", last4: true });
    expect(r.matched).toEqual(["COGL0411.NEF"]);
  });

  it("never matches non-image files", () => {
    const r = matchFiles(["other"], files, { ext: "all", last4: false });
    expect(r.matched).toEqual([]);
  });
});

describe("folderIdFrom", () => {
  it("reads the id out of the usual Drive links", () => {
    expect(folderIdFrom("https://drive.google.com/drive/folders/1AbCdEfGhIjK_lmn-op?usp=sharing")).toBe("1AbCdEfGhIjK_lmn-op");
    expect(folderIdFrom("https://drive.google.com/drive/u/1/folders/1AbCdEfGhIjKlmnop")).toBe("1AbCdEfGhIjKlmnop");
    expect(folderIdFrom("https://drive.google.com/open?id=1AbCdEfGhIjKlmnop")).toBe("1AbCdEfGhIjKlmnop");
  });
  it("rejects text that is not a link or an id", () => {
    expect(folderIdFrom("hello")).toBeNull();
  });
});
