import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchCity, writeFileAtomic } from "../../../../fetch-cities.mjs";

const city = { id: "test", c: [0, 0], r: 1 };
const geometry = [{ lat: 0, lon: 0 }, { lat: 0, lon: 0.001 }];
const street = { tags: { highway: "primary", name: "Main Road" }, geometry };
const water = { tags: { natural: "water" }, geometry };

afterEach(() => vi.unstubAllGlobals());

it("地图替换失败时保留旧文件且不留下临时文件,重试可完整替换", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "citydle-test-"));
  const file = path.join(dir, "city.json");
  try {
    fs.writeFileSync(file, "old");
    vi.spyOn(fs, "renameSync").mockImplementationOnce(() => { throw new Error("interrupted"); });
    expect(() => writeFileAtomic(file, "new")).toThrow("interrupted");
    expect(fs.readFileSync(file, "utf8")).toBe("old");
    expect(fs.readdirSync(dir)).toEqual(["city.json"]);
    writeFileAtomic(file, "new");
    expect(fs.readFileSync(file, "utf8")).toBe("new");
  } finally {
    vi.restoreAllMocks();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("Overpass 镜像竞速", () => {
  it("含错误提示的部分响应不能抢先取消有效镜像", async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json({ remark: "timeout", elements: [street] }))
      .mockImplementation(() => Response.json({ elements: [street, water] }));
    vi.stubGlobal("fetch", fetch);
    const result = await fetchCity(city);
    expect(result.counts).toMatchObject({ streets: 1, water: 1 });
  });

  it.each([
    { elements: [] },
    { elements: [water] },
    { elements: [street], remark: "timeout" },
  ])("所有镜像缺失或中断时拒绝产出城市数据 %#", async (response) => {
    vi.stubGlobal("fetch", () => Response.json(response));
    await expect(fetchCity(city)).rejects.toThrow(AggregateError);
  });
});
