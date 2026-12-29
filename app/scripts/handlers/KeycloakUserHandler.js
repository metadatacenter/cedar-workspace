// The Keycloak adapter is keycloak-js from npm, which the Angular build copies beside the bundle.
import Keycloak from "/workspace-build/keycloak/keycloak.js";

function getCedarAuthUrl() {
  var configuredUrl = window.cedarAuthUrl;
  if (configuredUrl) {
    return configuredUrl.replace(/\/$/, '');
  }
  // Each CEDAR application has a host of its own beside the sign-in host, such as
  // workspace.metadatacenter.org beside auth.metadatacenter.org.
  var location = window.location;
  var labels = location.hostname.split('.');
  if (labels.length < 3 || /^[0-9.]+$/.test(location.hostname)) {
    return location.origin;
  }
  labels[0] = 'auth';
  return location.protocol + '//' + labels.join('.') + (location.port ? ':' + location.port : '');
}

/**
 * Where the browser lets the sign-in host store nothing from a hidden frame, the adapter looks for the
 * present sign-in by sending the whole page there and back. As an ordinary move that trip is a step in the
 * browser's history, and Back returns to a page that sends itself away again. Replacing the page adds no step.
 */
function withoutHistoryStep(keycloak) {
  const login = keycloak.login;
  keycloak.login = function (options) {
    if (!options || options.prompt !== 'none') {
      return login.call(keycloak, options);
    }
    return keycloak.createLoginUrl(options).then(function (url) {
      window.location.replace(url);
      // The page is leaving, so nothing that waits for the sign-in goes on.
      return new Promise(function () {});
    });
  };
  return keycloak;
}

function KeycloakUserHandler() {

  function createKeycloak() {
    return new Keycloak({
      "realm"   : "CEDAR",
      "url"     : getCedarAuthUrl(),
      "clientId": window.cedarKeycloakClientId || "cedar-angular-app"
    });
  }

  let keycloak = withoutHistoryStep(createKeycloak());

  this.doLogin = function () {
    keycloak.login();
  };

  this.doLogout = function (options) {
    return keycloak.logout(options);
  };

  this.getToken = function () {
    return keycloak.token;
  };

  this.getParsedToken = function () {
    return keycloak.tokenParsed;
  };

  this.refreshToken = function (minValidity, successCallback, errorCallback) {
    return keycloak.updateToken(minValidity).then(function (refreshed) {
      return successCallback(refreshed);
    }).catch(function () {
      return errorCallback();
    });
  };

  /**
   * Re-check the SSO cookie silently in a hidden frame after another tab signed in.
   * Never redirects this tab, so unsaved edits remain intact if the session is still ended.
   */
  this.checkSso = function (successCallback, errorCallback) {
    const fresh = createKeycloak();
    fresh.login = function () {
      return Promise.reject(new Error('Interactive sign-in required'));
    };
    return fresh.init({
          onLoad: 'check-sso',
          silentCheckSsoRedirectUri: window.location.origin + '/silent-check-sso.html',
          checkLoginIframe: false,
          pkceMethod: 'S256'
        }).then(function (authenticated) {
      if (authenticated && fresh.token) {
        fresh.login = Keycloak.prototype.login;
        keycloak = withoutHistoryStep(fresh);
        return successCallback(true);
      }
      return errorCallback();
    }).catch(function () {
      return errorCallback();
    });
  };

  this.initUserHandler = function (successCallback, failureCallback) {
    return keycloak.init({
          onLoad: 'check-sso',
          silentCheckSsoRedirectUri: window.location.origin + '/silent-check-sso.html',
          // A browser application cannot keep a client secret. Proof Key for Code Exchange binds
          // the authorization code to this page, so a code seen anywhere else cannot be redeemed.
          pkceMethod: 'S256'
        }).then(function (authenticated) {
      return successCallback(authenticated);
    }).catch(function (error) {
      // Keep the adapter's error and stack available without logging tokens or auth state.
      console.error('CEDAR authentication initialization failed', error);
      return failureCallback(error);
    });
  };
}

// The application reads the handler from the window, where a test can put a stand-in.
window.KeycloakUserHandler = KeycloakUserHandler;
