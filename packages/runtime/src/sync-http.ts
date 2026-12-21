import { Worker, MessageChannel, receiveMessageOnPort } from 'node:worker_threads';
import type { MessagePort } from 'node:worker_threads';

export interface SyncResponse {
  status: number;
  text: string;
}

const WORKER_CODE = `
const { workerData } = require('node:worker_threads');
const port = workerData.port;
port.on('message', async (req) => {
  const signal = new Int32Array(req.signal);
  try {
    const res = await fetch(req.url, { method: req.method, headers: req.headers, body: req.body });
    const text = await res.text();
    port.postMessage({ ok: true, status: res.status, text });
  } catch (err) {
    port.postMessage({ ok: false, error: String((err && err.message) || err) });
  }
  Atomics.store(signal, 0, 1);
  Atomics.notify(signal, 0);
});
`;

export class SyncHttp {
  private worker: Worker;
  private port: MessagePort;
  private signal: Int32Array;
  private buffer: SharedArrayBuffer;
  private baseUrl: string;

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl;
    const channel = new MessageChannel();
    this.port = channel.port1;
    this.buffer = new SharedArrayBuffer(4);
    this.signal = new Int32Array(this.buffer);
    this.worker = new Worker(WORKER_CODE, {
      eval: true,
      workerData: { port: channel.port2 },
      transferList: [channel.port2],
    });
  }

  request(method: string, path: string, body?: unknown): SyncResponse {
    const id = Math.random().toString(36).slice(2);
    Atomics.store(this.signal, 0, 0);
    this.port.postMessage({
      id,
      url: this.baseUrl + path,
      method,
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: this.buffer,
    });
    const deadline = Date.now() + 30000;
    for (;;) {
      const received = receiveMessageOnPort(this.port);
      if (received) {
        const message = received.message as any;
        if (!message.ok) throw new Error(String(message.error || '请求失败'));
        return { status: message.status, text: message.text };
      }
      if (Date.now() > deadline) throw new Error('同步请求超时');
      Atomics.wait(this.signal, 0, 0, 200);
    }
  }

  close(): void {
    void this.worker.terminate();
  }
}
