import { inject } from "@angular/core";
import { NavigationEnd, Router } from "@angular/router";
import { PageTitles } from "./page-title";

declare global {
  interface Window {
    /** The Google Analytics 4 measurement ID, which version.js sets from CEDAR_GA4_TRACKING_ID. */
    cedarGA4TrackingId?: string;
    /** The command queue gtag.js reads. */
    dataLayer?: unknown[];
  }
}

/** Records a page view with Google Analytics. */
export interface Analytics {
  pageView(title: string): void;
}

/** A Google Analytics 4 measurement ID, as G- and letters and digits. */
const measurementId = /^G-[A-Z0-9]+$/;

/**
 * An address without its query or fragment. A search term, a folder or an OAuth code in the address
 * never reaches Google.
 */
function withoutQuery(address: string): string {
  try {
    const url = new URL(address);
    return url.origin + url.pathname;
  } catch {
    return "";
  }
}

/**
 * Load Google Analytics 4 when the deployment supplies a measurement ID. Without one the ID is
 * "false" or empty, as in a development build, and nothing is loaded; nor is anything loaded for
 * an ID of another form.
 *
 * Google is told every address without its query or fragment, and it sends no page view of its
 * own: each one `pageView` records names the page by its route alone, since a page's own title
 * can carry a search term or a folder's name.
 */
export function loadAnalytics(): Analytics | null {
  const id = window.cedarGA4TrackingId;
  if (!id || id === "false") return null;
  if (!measurementId.test(id)) {
    console.warn("Google Analytics is not loaded: the measurement ID is not of the form G-…");
    return null;
  }
  const queue = (window.dataLayer ??= []);
  // gtag.js accepts a command only in the form Google's snippet queues it: the arguments
  // object of the call, not an array of the same values.
  function gtag(..._command: unknown[]) {
    queue.push(arguments);
  }
  gtag("js", new Date());
  gtag("config", id, {
    page_location: withoutQuery(location.href),
    page_referrer: document.referrer && withoutQuery(document.referrer),
    send_page_view: false,
  });
  const script = document.createElement("script");
  script.async = true;
  script.src =
    "https://www.googletagmanager.com/gtag/js?id=" + encodeURIComponent(id);
  document.head.append(script);
  return {
    pageView(title) {
      gtag("event", "page_view", {
        page_location: withoutQuery(location.href),
        page_title: title,
      });
    },
  };
}

/** Record a page view after each navigation, named by the route rather than by what the page shows. */
export function trackPageViews(analytics: Analytics) {
  const router = inject(Router);
  const titles = inject(PageTitles);
  router.events.subscribe((event) => {
    if (event instanceof NavigationEnd)
      analytics.pageView(titles.routeTitle(router.routerState.snapshot));
  });
}
