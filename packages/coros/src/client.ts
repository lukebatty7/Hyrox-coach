/**
 * Direct connection to the COROS MCP server (https://mcp.coros.com/mcp) for
 * running Hyrox Coach outside Claude: a CLI, a cron job, a self-hosted app.
 *
 * Uses the MCP SDK's OAuth support (dynamic client registration + PKCE) with a
 * loopback redirect. Tokens are stored in ~/.hyrox-coach/coros-oauth.json.
 *
 * NOTE: COROS documents "HTTP OAuth" for this server but not whether it accepts
 * dynamically registered third-party clients. If registration is refused, use
 * the Claude connector route (the PoC artifact / Claude + hyrox-coach MCP).
 */
import { createServer } from "node:http";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { exec } from "node:child_process";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { UnauthorizedError, type OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import type { OAuthClientInformationMixed, OAuthClientMetadata, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import type { CorosGateway } from "./sync.js";

export const COROS_MCP_URL = {
  global: "https://mcp.coros.com/mcp",
  eu: "https://mcpeu.coros.com/mcp",
  us: "https://mcpus.coros.com/mcp",
  cn: "https://mcpcn.coros.com/mcp",
} as const;

const STORE_DIR = join(homedir(), ".hyrox-coach");
const STORE = join(STORE_DIR, "coros-oauth.json");
const PORT = Number(process.env.HYROX_COACH_OAUTH_PORT ?? 8976);

interface Stored { client?: OAuthClientInformationMixed; tokens?: OAuthTokens; verifier?: string }

class FileOAuthProvider implements OAuthClientProvider {
  private cache?: Stored;
  get redirectUrl() { return `http://127.0.0.1:${PORT}/callback`; }
  get clientMetadata(): OAuthClientMetadata {
    return {
      client_name: "Hyrox Coach",
      redirect_uris: [this.redirectUrl],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    };
  }
  private async load(): Promise<Stored> {
    if (this.cache) return this.cache;
    try { this.cache = JSON.parse(await readFile(STORE, "utf8")) as Stored; } catch { this.cache = {}; }
    return this.cache;
  }
  private async save(patch: Partial<Stored>) {
    this.cache = { ...(await this.load()), ...patch };
    await mkdir(STORE_DIR, { recursive: true });
    await writeFile(STORE, JSON.stringify(this.cache, null, 2), { mode: 0o600 });
  }
  async clientInformation() { return (await this.load()).client; }
  async saveClientInformation(client: OAuthClientInformationMixed) { await this.save({ client }); }
  async tokens() { return (await this.load()).tokens; }
  async saveTokens(tokens: OAuthTokens) { await this.save({ tokens }); }
  async saveCodeVerifier(verifier: string) { await this.save({ verifier }); }
  async codeVerifier() { return (await this.load()).verifier ?? ""; }
  redirectToAuthorization(url: URL) {
    console.error(`\nAuthorise Hyrox Coach with COROS:\n  ${url.href}\n`);
    const opener = process.platform === "darwin" ? "open" : process.platform === "win32" ? "start" : "xdg-open";
    exec(`${opener} "${url.href}"`, () => undefined);
  }
}

function waitForCode(): Promise<string> {
  return new Promise((resolve, reject) => {
    const srv = createServer((req, res) => {
      const u = new URL(req.url ?? "/", `http://127.0.0.1:${PORT}`);
      const code = u.searchParams.get("code");
      const err = u.searchParams.get("error");
      res.end(code ? "COROS connected. You can close this tab." : `Authorisation failed: ${err ?? "no code"}`);
      srv.close();
      if (code) resolve(code); else reject(new Error(err ?? "No authorisation code"));
    });
    srv.listen(PORT, "127.0.0.1");
    setTimeout(() => { srv.close(); reject(new Error("Timed out waiting for COROS authorisation")); }, 5 * 60_000);
  });
}

export async function connectCoros(url: string = COROS_MCP_URL.eu): Promise<{ client: Client; gateway: CorosGateway }> {
  const provider = new FileOAuthProvider();
  const make = () => new StreamableHTTPClientTransport(new URL(url), { authProvider: provider });
  const client = new Client({ name: "hyrox-coach", version: "0.1.0" });
  let transport = make();
  try {
    await client.connect(transport);
  } catch (e) {
    if (!(e instanceof UnauthorizedError)) throw e;
    const code = await waitForCode();
    await transport.finishAuth(code);
    transport = make();
    await client.connect(transport);
  }
  const gateway: CorosGateway = {
    async call(name, args) {
      const res = await client.callTool({ name, arguments: args });
      if (res.isError) throw new Error(`COROS ${name} failed: ${JSON.stringify(res.content)}`);
      return res;
    },
  };
  return { client, gateway };
}
