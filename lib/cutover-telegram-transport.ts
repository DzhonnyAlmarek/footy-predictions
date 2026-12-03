import https from "node:https";

export function useTelegramAlternateIp(): boolean {
  return process.env.DEPLOY_TARGET === "yandex-neon-cutover-preview" ||
    process.env.CUTOVER_TELEGRAM_USE_ALTERNATE_IP === "true";
}

export async function sendTelegramViaAlternateIp(path: string, body: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const request = https.request({
      hostname: "149.154.167.220",
      servername: "api.telegram.org",
      rejectUnauthorized: true,
      method: "POST",
      path,
      agent: false,
      signal: AbortSignal.timeout(7000),
      headers: { Host: "api.telegram.org", "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(body) },
    }, (response) => {
      let data = "";
      response.setEncoding("utf8");
      response.on("data", (chunk: string) => {
        data += chunk;
        if (data.length > 16384) request.destroy(new Error("telegram_response_too_large"));
      });
      response.on("error", reject);
      response.on("end", () => {
        try {
          const payload = JSON.parse(data);
          if (response.statusCode !== 200 || payload?.ok !== true ||
              !Number.isSafeInteger(payload?.result?.message_id)) throw new Error("telegram_send_failed");
          resolve();
        } catch (error) { reject(error); }
      });
    });
    request.on("error", reject);
    request.end(body);
  });
}

