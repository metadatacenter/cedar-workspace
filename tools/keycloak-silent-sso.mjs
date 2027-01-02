import { createHash } from "node:crypto";

// keycloak-js 26.2.5 has no adapter hook for the private silent check. Keep
// upstream PKCE, state, nonce and token processing. Only its iframe transport
// changes. Review a new adapter before staging it, including any upstream fix.
const upstreamHash = "e77ac54c8501a4e93f054e3eb8c6bb0003b127004359c17bd4a22424c8d3e24e";

const silentCheck = `  // CEDAR modification: read the passive same-origin return in the parent.
  // Older builds still need their original script-based silent-check-sso.html.
  async #checkSsoSilently () {
    const redirect = new URL('/silent-sso-return.html', this.silentCheckSsoRedirectUri)
    if (redirect.origin !== location.origin) throw new Error('Expected a same-origin SSO callback')
    const src = await this.createLoginUrl({ prompt: 'none', redirectUri: redirect.href })
    const iframe = document.createElement('iframe')
    iframe.title = 'keycloak-silent-check-sso'
    iframe.hidden = true
    iframe.setAttribute('sandbox', 'allow-same-origin')
    iframe.src = src
    let timer
    try {
      const response = await new Promise((resolve, reject) => {
        timer = setTimeout(() => reject(new Error('Silent sign-in timed out')), this.messageReceiveTimeout)
        iframe.onload = () => {
          try {
            const url = new URL(iframe.contentWindow.location.href)
            if (url.origin !== redirect.origin || url.pathname !== redirect.pathname ||
                iframe.contentDocument?.body?.id !== 'cedar-silent-sso-return') {
              throw new Error('Unexpected silent sign-in redirect')
            }
            resolve(url.href)
          } catch (error) {
            reject(error)
          }
        }
        document.body.appendChild(iframe)
      })
      const oauth = this.#parseCallback(response)
      if (!oauth?.valid || oauth.redirectUri !== redirect.href) throw new Error('Invalid silent sign-in callback')
      await this.#processCallback(oauth)
    } finally {
      clearTimeout(timer)
      iframe.remove()
    }
  };`;

export function workspaceKeycloak(source) {
  if (createHash("sha256").update(source).digest("hex") !== upstreamHash) {
    throw new Error("Review the Workspace silent SSO transport for this version of keycloak-js");
  }
  const start = source.indexOf("  async #checkSsoSilently ()");
  const end = source.indexOf("\n  };", start);
  if (start < 0 || end < 0) throw new Error("Missing Keycloak silent SSO method");
  return source.slice(0, start) + silentCheck + source.slice(end + "\n  };".length);
}
