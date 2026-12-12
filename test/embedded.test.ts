import { expect, test, vi } from "vitest"
import { connect, initialPath } from "@/embedded/bridge"

function fixture() {
  const back = vi.fn()
  const mount = vi.fn(async (_path: string) => back)
  const send = vi.fn()
  const port = { postMessage: send, close: vi.fn() } as unknown as MessagePort
  const client = connect(port, mount)
  const receive = (data: unknown) =>
    port.onmessage?.call(port, new MessageEvent("message", { data }))
  return { client, mount, send, receive, back }
}

test("only a positive exact transaction id can enter memory navigation", async () => {
  expect(initialPath()).toBe("/")
  for (const id of [0, -1, 0.1, NaN, Number.MAX_SAFE_INTEGER + 1])
    expect(() => initialPath(id)).toThrow()
  const { mount, receive, back, send } = fixture()
  await receive({ type: "start", open: 59 })
  expect(mount).toHaveBeenCalledWith("/transactions?open=59")
  await receive({ type: "back" })
  expect(back).toHaveBeenCalledOnce()
  await receive({ type: "start", open: 60 })
  expect(mount).toHaveBeenCalledOnce()
  expect(send).toHaveBeenCalledWith({ type: "error" })
})

test("operation messages contain no headers or credentials; replies match by id", async () => {
  const { client, receive, send } = fixture()
  await expect(client.request("/api/settings")).rejects.toThrow()
  await receive({ type: "start" })
  await expect(client.request("/another-service")).rejects.toThrow()
  const read = client.request("/api/transactions?limit=1")
  const write = client.request("/api/transactions/3", {
    method: "PATCH",
    body: JSON.stringify({ notes: "sample" }),
    headers: { "x-fixture": "omit" },
  })
  expect(send.mock.calls).toEqual([
    [{ type: "request", id: 1, method: "GET", path: "/transactions?limit=1" }],
    [
      {
        type: "request",
        id: 2,
        method: "PATCH",
        path: "/transactions/3",
        body: { notes: "sample" },
      },
    ],
  ])
  await receive({ type: "response", id: 2, status: 204 })
  await receive({
    type: "response",
    id: 1,
    status: 404,
    body: { error: "not found" },
  })
  expect((await write).status).toBe(204)
  expect(await (await read).json()).toEqual({ error: "not found" })
})

test("malformed startup cannot mount, navigate or open a second channel", async () => {
  const { receive, mount, send, client } = fixture()
  await receive({ type: "start", open: "1" })
  await receive({ type: "start", open: 1 })
  expect(mount).not.toHaveBeenCalled()
  expect(send.mock.calls).toEqual([[{ type: "error" }]])
  await expect(client.request("/api/settings")).rejects.toThrow()
})

test("an unanswered write closes the channel without replay", async () => {
  vi.useFakeTimers()
  try {
    const { receive, send, client } = fixture()
    await receive({ type: "start" })
    const pending = expect(
      client.request("/api/transactions/3", { method: "DELETE" })
    ).rejects.toThrow()
    await vi.advanceTimersByTimeAsync(15000)
    await pending
    await receive({ type: "response", id: 1, status: 204 })
    expect(send.mock.calls).toEqual([
      [{ type: "request", method: "DELETE", path: "/transactions/3", id: 1 }],
      [{ type: "error" }],
    ])
  } finally {
    vi.useRealTimers()
  }
})

test.each([401, 403, 302, 503, 0])(
  "status %i drops pending work and closes the channel",
  async (status) => {
    const { client, receive, send } = fixture()
    await receive({ type: "start" })
    const rejected = Promise.all(
      [client.request("/api/settings"), client.request("/api/accounts")].map(
        async (result) => expect(result).rejects.toThrow()
      )
    )
    await receive({ type: "response", id: 1, status })
    await rejected
    await expect(client.request("/api/settings")).rejects.toThrow()
    expect(send).toHaveBeenLastCalledWith({ type: "error" })
  }
)
