import { describe, expect, it } from "vitest";
import { chooseRoute, measureRelayRttMs, median, relayHealthUrl } from "../../web/src/route-advisor.js";
import { buildDownloadUrlDragData, canDragOut } from "../../web/src/drag-out.js";
import { uploadFileResumable } from "../../web/src/upload-resume.js";

describe("đột phá 2: tự chọn đường nhanh nhất", () => {
  it("LAN nhanh -> LAN; LAN hỏng -> relay; LAN yếu relay tốt -> relay; relay hỏng -> LAN", () => {
    expect(chooseRoute({ lanMbps: 120, relayRttMs: 40 }).route).toBe("lan");
    expect(chooseRoute({ lanMbps: null, relayRttMs: 80 }).route).toBe("remote");
    expect(chooseRoute({ lanMbps: 2, relayRttMs: 90 }).route).toBe("remote");
    expect(chooseRoute({ lanMbps: 2, relayRttMs: null }).route).toBe("lan");
    expect(chooseRoute({ lanMbps: null, relayRttMs: null }).route).toBe("lan");
  });
  it("relayHealthUrl + median + đo RTT trung vị thật", async () => {
    expect(relayHealthUrl("wss://relay.example/ws")).toBe("https://relay.example/health");
    expect(relayHealthUrl("ftp://x")).toBeNull();
    expect(median([30, 10, 20])).toBe(20);
    let t = 0;
    const rtt = await measureRelayRttMs("wss://relay.example/ws", {
      now: () => t,
      fetchImpl: (async () => { t += 50; return new Response("{}", { status: 200 }); }) as typeof fetch,
    });
    expect(rtt).toBe(50);
    const down = await measureRelayRttMs("wss://relay.example/ws", {
      fetchImpl: (async () => { throw new Error("down"); }) as typeof fetch,
    });
    expect(down).toBeNull();
  });
});

describe("đột phá 3: kéo thả ra app khác", () => {
  it("chỉ file an toàn mới kéo được; DownloadURL đúng định dạng, tên độc bị làm sạch", () => {
    expect(canDragOut({ kind: "file" })).toBe(true);
    expect(canDragOut({ kind: "file", dangerous: true })).toBe(false);
    expect(canDragOut({ kind: "file", quarantined: true })).toBe(false);
    expect(canDragOut({ kind: "file", checksumStatus: "mismatch" })).toBe(false);
    expect(canDragOut({ kind: "text" })).toBe(false);
    expect(buildDownloadUrlDragData("image/png", "a:b.png", "http://x/f"))
      .toBe("image/png:a_b.png:http://x/f");
    expect(buildDownloadUrlDragData("bad mime", "f.bin", "http://x/f"))
      .toBe("application/octet-stream:f.bin:http://x/f");
  });
});

describe("đột phá 1: gửi tiếp khi đứt mạng", () => {
  it("đứt giữa chunk + đứt lúc complete vẫn nối đúng offset, SHA chốt cuối", async () => {
    const data = new Uint8Array(3000).map((_, i) => i % 251);
    const file = new File([data], "video.mp4", { type: "video/mp4", lastModified: 1 });
    let offset = 0;
    let chunkCalls = 0;
    let completeCalls = 0;
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      const u = String(url);
      if (u.endsWith("/api/uploads/init"))
        return Response.json({ ok: true, data: { uploadId: "u1", chunkSize: 1000, offset: 0, expiresAt: Date.now() + 60000 } });
      if (u.endsWith("/chunk")) {
        chunkCalls += 1;
        if (chunkCalls === 2) throw new Error("network drop");
        const body = init?.body as Uint8Array;
        offset += body.length;
        return Response.json({ ok: true, data: { offset } });
      }
      if (u.endsWith("/complete")) {
        completeCalls += 1;
        if (completeCalls === 1) throw new Error("network drop at complete");
        const sent = JSON.parse(String(init?.body)) as { expectedSha256?: string };
        expect(sent.expectedSha256).toMatch(/^[0-9a-f]{64}$/);
        return Response.json({ ok: true, data: { files: [{ name: "video.mp4" }], sha256: sent.expectedSha256, checksumStatus: "verified", savedOnPc: true } });
      }
      // GET status sync offset
      return Response.json({ ok: true, data: { uploadId: "u1", offset, size: file.size, chunkSize: 1000, status: "uploading", expiresAt: Date.now() + 60000 } });
    }) as typeof fetch;
    const result = await uploadFileResumable({
      file, chunkSize: 1000, fetchImpl, storage: null,
      sleepImpl: async () => undefined,
      backoff: { baseMs: 1, maxMs: 2, jitterRatio: 0 },
    });
    expect(offset).toBe(3000);
    expect(result.resumedCount).toBeGreaterThanOrEqual(1);
    expect(result.checksumStatus).toBe("verified");
    expect(completeCalls).toBe(2);
  });
});
