import { useState } from "react";
import { useAction, useConvexAuth, useMutation, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";

function requestFromFragment() {
  try {
    const search = decodeURIComponent(window.location.hash.slice("#chatgpt=".length));
    return search.length <= 6000 ? search : "";
  } catch { return ""; }
}

export function ChatGPTConsent() {
  const { isAuthenticated } = useConvexAuth();
  const [search] = useState(requestFromFragment);
  const request = useQuery(api.chatgpt.consent, isAuthenticated ? { search } : "skip");
  const approve = useAction(api.chatgpt.approve);
  const [create, setCreate] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  async function connect() {
    if (!request || busy || !isAuthenticated || request.origin !== window.location.origin) return;
    setBusy(true);
    setError(false);
    try {
      const callback = await approve({ search, create, userId: request.userId });
      window.location.replace(callback);
    } catch {
      setBusy(false);
      setError(true);
    }
  }

  return (
    <main className="login-pane" style={{ height: "100dvh", overflow: "auto" }}>
      <section className="login-card" style={{ margin: "auto" }}>
        <h1 className="login-title">Connect Vellum to ChatGPT?</h1>
        {request === undefined ? (
          <p role="status">Waiting for Vellum to verify your sign-in…</p>
        ) : !request || request.origin !== window.location.origin ? (
          <p role="alert">This connection request is invalid. Start again from ChatGPT.</p>
        ) : (
          <>
            <p className="login-sub">Signed in as <strong>{request.email}</strong></p>
            <p>ChatGPT can search and read pages you own, including pages you’ve shared. Vault, Trash and other people’s pages are excluded.</p>
            {request.create && (
              <label className="login-remember">
                <input type="checkbox" checked={create} disabled={busy}
                  onChange={event => setCreate(event.target.checked)} />
                Also allow ChatGPT to create new private notes
              </label>
            )}
            <p className="login-sub">ChatGPT can’t edit or delete existing pages. This replaces any previous connection. Disconnect anytime in Settings → Security.</p>
            {error && <p className="login-error" role="alert">Couldn’t connect. Try again or restart from ChatGPT.</p>}
            <button className="login-submit" disabled={busy} onClick={connect}>
              {busy ? "Connecting…" : create ? "Allow reading and creating notes" : "Allow read-only access"}
            </button>
            <button className="login-flip" disabled={busy} onClick={() => window.location.replace(request.cancel)}>
              Cancel
            </button>
          </>
        )}
      </section>
    </main>
  );
}

export function ChatGPTConnection() {
  const { isAuthenticated } = useConvexAuth();
  const grant = useQuery(api.account.me, isAuthenticated ? {} : "skip")?.chatgpt;
  const disconnect = useMutation(api.chatgpt.disconnect);
  const [error, setError] = useState(false);
  if (!grant) return null;
  return (
    <>
      <div className="settings-row">
        <span>
          ChatGPT · {grant.create ? "Read and create" : "Read only"}
          <span className="settings-note" style={{ display: "block" }}>
            {grant.expires ? "Access ends by " + new Date(grant.expires).toLocaleDateString() : "Session ended"}
          </span>
        </span>
        <button className="btn subtle" onClick={async () => {
          setError(false);
          try { await disconnect({}); } catch { setError(true); }
        }}>Disconnect ChatGPT</button>
      </div>
      {error && <p role="alert">Couldn’t disconnect. Check your connection and retry.</p>}
    </>
  );
}
