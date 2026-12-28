export class JsonRpcError extends Error {
  constructor(code, message, data = undefined) {
    super(message);
    this.name = "JsonRpcError";
    this.code = code;
    if (data !== undefined) {
      this.data = data;
    }
  }

  toJSON() {
    const out = { code: this.code, message: this.message };
    if (this.data !== undefined) {
      out.data = this.data;
    }
    return out;
  }
}

function debugLog(...args) {
  if (process.env.PERPLEXITY_ACP_DEBUG === "1") {
    process.stderr.write(`[perplexity-computer-acp] ${args.join(" ")}\n`);
  }
}

export class JsonRpcPeer {
  constructor(readable, writable, options = {}) {
    this.readable = readable;
    this.writable = writable;
    this.label = options.label ?? "peer";
    this.requestHandlers = new Map();
    this.notificationHandlers = new Map();
    this.defaultNotificationHandler = null;
    this.pending = new Map();
    this.closeListeners = new Set();
    this.nextId = 1;
    this.buffer = "";
    this.closed = false;
    this.inputEnded = false;
    this.inFlightRequests = 0;

    this._onData = (chunk) => this._handleData(chunk);
    this._onEnd = () => {
      if (this.inputEnded || this.closed) {
        return;
      }
      if (this.buffer.trim()) {
        const trailing = this.buffer.trim();
        this.buffer = "";
        this._handleLine(trailing);
      }
      this.inputEnded = true;
      if (this.inFlightRequests === 0) {
        this._handleClose(new Error(`${this.label} stream closed`));
      }
    };
    this._onError = (err) => this._handleClose(err instanceof Error ? err : new Error(String(err)));

    if (typeof this.readable.setEncoding === "function") {
      this.readable.setEncoding("utf8");
    }
    this.readable.on("data", this._onData);
    this.readable.on("end", this._onEnd);
    this.readable.on("close", this._onEnd);
    this.readable.on("error", this._onError);

    if (this.writable && typeof this.writable.on === "function") {
      this.writable.on("error", () => {
        // Ignore broken pipe errors during shutdown.
      });
    }
  }

  onRequest(method, handler) {
    this.requestHandlers.set(method, handler);
  }

  onNotification(method, handler) {
    this.notificationHandlers.set(method, handler);
  }

  onAnyNotification(handler) {
    this.defaultNotificationHandler = handler;
  }

  onClose(listener) {
    this.closeListeners.add(listener);
    return () => this.closeListeners.delete(listener);
  }

  _write(message) {
    if (this.closed || !this.writable || this.writable.destroyed || this.writable.writableEnded) {
      return;
    }
    const line = `${JSON.stringify(message)}\n`;
    debugLog(`-> ${this.label}:`, line.trim().slice(0, 600));
    try {
      this.writable.write(line);
    } catch {
      // Stream closed concurrently.
    }
  }

  request(method, params = {}, timeoutMs = 0) {
    if (this.closed) {
      return Promise.reject(new Error(`${this.label} is closed`));
    }
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      let timer = null;
      if (timeoutMs > 0) {
        timer = setTimeout(() => {
          this.pending.delete(id);
          reject(new JsonRpcError(-32001, `${this.label} request "${method}" timed out after ${timeoutMs}ms`));
        }, timeoutMs);
        if (typeof timer.unref === "function") {
          timer.unref();
        }
      }
      this.pending.set(id, { resolve, reject, timer, method });
      this._write({ jsonrpc: "2.0", id, method, params });
    });
  }

  notify(method, params = {}) {
    if (this.closed) {
      return;
    }
    this._write({ jsonrpc: "2.0", method, params });
  }

  _handleData(chunk) {
    this.buffer += typeof chunk === "string" ? chunk : chunk.toString("utf8");
    for (let nl = this.buffer.indexOf("\n"); nl >= 0; nl = this.buffer.indexOf("\n")) {
      const line = this.buffer.slice(0, nl).trim();
      this.buffer = this.buffer.slice(nl + 1);
      if (line) {
        this._handleLine(line);
      }
    }
  }

  _handleLine(line) {
    debugLog(`<- ${this.label}:`, line.slice(0, 600));
    let msg;
    try {
      msg = JSON.parse(line);
    } catch (err) {
      debugLog(`invalid JSON from ${this.label}:`, err instanceof Error ? err.message : String(err));
      return;
    }
    if (!msg || typeof msg !== "object" || Array.isArray(msg)) {
      return;
    }

    const hasId = Object.prototype.hasOwnProperty.call(msg, "id") && msg.id !== null && msg.id !== undefined;
    const hasMethod = typeof msg.method === "string";

    if (hasMethod && hasId) {
      void this._dispatchRequest(msg);
      return;
    }
    if (hasMethod) {
      this._dispatchNotification(msg);
      return;
    }
    if (hasId) {
      this._dispatchResponse(msg);
    }
  }

  async _dispatchRequest(msg) {
    const handler = this.requestHandlers.get(msg.method);
    if (!handler) {
      this._write({
        jsonrpc: "2.0",
        id: msg.id,
        error: { code: -32601, message: `Method not found: ${msg.method}` },
      });
      return;
    }
    this.inFlightRequests += 1;
    try {
      const result = await handler(msg.params ?? {}, msg.id);
      this._write({
        jsonrpc: "2.0",
        id: msg.id,
        result: result === undefined ? null : result,
      });
    } catch (err) {
      if (err instanceof JsonRpcError) {
        this._write({
          jsonrpc: "2.0",
          id: msg.id,
          error: err.toJSON(),
        });
      } else {
        const message = err instanceof Error ? err.message : String(err);
        this._write({
          jsonrpc: "2.0",
          id: msg.id,
          error: { code: -32603, message },
        });
      }
    } finally {
      this.inFlightRequests -= 1;
      if (this.inputEnded && this.inFlightRequests === 0) {
        this._handleClose(new Error(`${this.label} stream closed`));
      }
    }
  }

  _dispatchNotification(msg) {
    const handler = this.notificationHandlers.get(msg.method);
    if (handler) {
      try {
        const out = handler(msg.params ?? {});
        if (out && typeof out.catch === "function") {
          out.catch((err) => {
            debugLog(`notification handler error (${msg.method}):`, err instanceof Error ? err.message : String(err));
          });
        }
      } catch (err) {
        debugLog(`notification handler error (${msg.method}):`, err instanceof Error ? err.message : String(err));
      }
      return;
    }
    if (this.defaultNotificationHandler) {
      try {
        this.defaultNotificationHandler(msg.method, msg.params ?? {});
      } catch (err) {
        debugLog(`default notification handler error (${msg.method}):`, err instanceof Error ? err.message : String(err));
      }
    }
  }

  _dispatchResponse(msg) {
    const entry = this.pending.get(msg.id);
    if (!entry) {
      return;
    }
    this.pending.delete(msg.id);
    if (entry.timer) {
      clearTimeout(entry.timer);
    }
    if (msg.error && typeof msg.error === "object") {
      entry.reject(
        new JsonRpcError(
          typeof msg.error.code === "number" ? msg.error.code : -32603,
          typeof msg.error.message === "string" ? msg.error.message : "Upstream RPC error",
          msg.error.data,
        ),
      );
    } else {
      entry.resolve(msg.result);
    }
  }

  _handleClose(err) {
    if (this.closed) {
      return;
    }
    this.closed = true;
    for (const entry of this.pending.values()) {
      if (entry.timer) {
        clearTimeout(entry.timer);
      }
      entry.reject(err);
    }
    this.pending.clear();
    for (const listener of this.closeListeners) {
      try {
        listener(err);
      } catch {
        // Ignore close listener errors.
      }
    }
    this.closeListeners.clear();
  }

  close() {
    if (this.buffer.trim()) {
      const trailing = this.buffer.trim();
      this.buffer = "";
      this._handleLine(trailing);
    }
    this._handleClose(new Error(`${this.label} closed`));
    this.readable.off("data", this._onData);
    this.readable.off("end", this._onEnd);
    this.readable.off("close", this._onEnd);
    this.readable.off("error", this._onError);
  }
}
