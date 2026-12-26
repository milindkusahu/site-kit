import { createServer } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { fetchRaw } from "../checks/audit/fetch.mjs";

const REPLY = "HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nContent-Length: 2\r\nConnection: close\r\n\r\nhi";
let server;

afterEach(() => new Promise((resolve) => server.close(resolve)));

async function serve(drops, drop = (socket) => socket.resetAndDestroy()) {
  const seen = { requests: 0 };
  server = createServer((socket) => {
    socket.on("error", () => {});
    socket.once("data", () => {
      seen.requests += 1;
      if (seen.requests <= drops) drop(socket);
      else socket.end(REPLY);
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { seen, url: `http://127.0.0.1:${server.address().port}/sitemap.xml` };
}

describe("audit requests on a connection the server has dropped", () => {
  it("asks a second time after one reset", async () => {
    const { seen, url } = await serve(1);
    expect(await fetchRaw(url)).toMatchObject({ status: 200, body: "hi" });
    expect(seen.requests).toBe(2);
  });

  it("asks a second time after the server closed the connection without an answer", async () => {
    const { seen, url } = await serve(1, (socket) => socket.end());
    expect(await fetchRaw(url)).toMatchObject({ status: 200, body: "hi" });
    expect(seen.requests).toBe(2);
  });

  it("gives up after the second closed connection", async () => {
    const { seen, url } = await serve(5, (socket) => socket.end());
    await expect(fetchRaw(url)).rejects.toThrow(`${url}: UND_ERR_SOCKET`);
    expect(seen.requests).toBe(2);
  });

  it("names the address and the cause when the second try is reset too, and doesn't try a third time", async () => {
    const { seen, url } = await serve(5);
    await expect(fetchRaw(url)).rejects.toThrow(`${url}: ECONNRESET`);
    expect(seen.requests).toBe(2);
  });

  it("doesn't ask again when nothing listens at the address", async () => {
    const { url } = await serve(0);
    await new Promise((resolve) => server.close(resolve));
    await expect(fetchRaw(url)).rejects.toThrow(`${url}: ECONNREFUSED`);
    server = createServer().listen(0);
  });
});
