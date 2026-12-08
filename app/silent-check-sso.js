// Keycloak's silent sign-in check loads this page in a frame and reads the answer from the address it
// posts. The script is a file of its own, so a Content Security Policy without inline scripts allows it.
parent.postMessage(location.href, location.origin);
