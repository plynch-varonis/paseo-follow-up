import { gitlabParts } from "../shared/forge";

/**
 * One Gitea repository's REST API (`host/owner/name`). The token is the host's own, `GITEA_TOKEN_<HOST>`
 * (server/gitea-api.ts), and only over https; localhost may use http, as scripts/glab-gitea does.
 */
export function giteaClient(repo: string, env: NodeJS.ProcessEnv = process.env, fetcher: typeof fetch = fetch) {
  const { host, path } = gitlabParts(repo);
  const name = `GITEA_TOKEN_${host.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}`;
  const api = `${/^(localhost|127\.0\.0\.1)(:|$)/.test(host) ? "http" : "https"}://${host}/api/v1`;
  const base = `${api}/repos/${path}`;
  const call = async (url: string, method = "GET", body?: unknown): Promise<Response> => {
    const token = env[name];
    if (!token) throw Object.assign(new Error(`Set ${name} to read ${repo}`), { status: 401 });
    const abort = new AbortController(); const timer = setTimeout(() => abort.abort(), 20_000);
    const res = await fetcher(url, { method, redirect: "error", signal: abort.signal, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      headers: { authorization: `token ${token}`, accept: "application/json", ...(body === undefined ? {} : { "content-type": "application/json" }) } }).finally(() => clearTimeout(timer));
    if (!res.ok) {
      const said = await res.json().then(j => (j as { message?: string })?.message, () => undefined);
      throw Object.assign(new Error(`Gitea answered ${res.status}${said ? `: ${said}` : ""}`), { status: res.status });
    }
    return res;
  };
  /** A path under the repository, or (from `/api/v1`) one outside it. */
  const get = async (sub: string): Promise<any> => (await call(base + sub)).json();
  return {
    owner: path.split("/")[0]!,
    get,
    root: async (sub: string): Promise<any> => (await call(api + sub)).json(),
    text: async (sub: string): Promise<string> => (await call(base + sub)).text(),
    post: async (sub: string, body?: unknown): Promise<any> => { const res = await call(base + sub, "POST", body ?? {}); return res.status === 204 ? null : res.json().catch(() => null); },
    /** Every row of a list. ponytail: 500 (10 pages of Gitea's 50); raise if a PR ever has more than that. */
    all: async (sub: string): Promise<any[]> => {
      const out: any[] = [];
      for (let page = 1; page <= 10; page++) {
        const got = await get(`${sub}${sub.includes("?") ? "&" : "?"}limit=50&page=${page}`) as any[];
        out.push(...got);
        if (got.length < 50) break;
      }
      return out;
    },
  };
}
export type GiteaClient = ReturnType<typeof giteaClient>;
