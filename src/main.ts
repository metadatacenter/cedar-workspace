import { ConfirmationOutlet } from "./app/confirmation";
import { Component, provideAppInitializer } from "@angular/core";
import { bootstrapApplication } from "@angular/platform-browser";
import { provideRouter, RouterOutlet, TitleStrategy, withRouterConfig } from "@angular/router";
import { Workspace } from "./app/workspace";
import {
  detectLanguage,
  loadWorkspaceTranslations,
  provideWorkspaceTranslations,
  startupFailureMessage,
} from "./app/i18n";
import { leaveDashboard } from "./app/dashboard-route";
import { leaveCategories } from "./app/category-route";
import { leaveGroups } from "./app/group-route";
import { metadataRoute, leaveMetadata } from "./app/metadata-route";
import { PageTitles } from "./app/page-title";
import { loadAnalytics, trackPageViews } from "./app/analytics";
import { focusPressedControls } from "./app/focus-return";
@Component({
  selector: "cedar-workspace",
  imports: [RouterOutlet, ConfirmationOutlet],
  template: "<router-outlet /><cedar-confirmation />",
})
class App {}
const language = detectLanguage();
document.documentElement.lang = language;
const analytics = loadAnalytics();
focusPressedControls(document);
void loadWorkspaceTranslations(language)
  .then(() =>
    bootstrapApplication(App, {
      providers: [
        provideWorkspaceTranslations(language),
        ...(analytics ? [provideAppInitializer(() => trackPageViews(analytics))] : []),
        // Each title is a translation key; the dashboard names itself after what it lists.
        { provide: TitleStrategy, useExisting: PageTitles },
        provideRouter([
          { path: "", pathMatch: "full", redirectTo: "dashboard" },
          {
            path: "dashboard",
            component: Workspace,
            canDeactivate: [leaveDashboard],
            runGuardsAndResolvers: "paramsOrQueryParamsChange",
          },
          { path: "messaging", redirectTo: "dashboard", pathMatch: "full" },
          {
            path: "profile",
            loadComponent: () =>
              import("./app/profile").then((module) => module.Profile),
            title: "Account.Profile.Title",
          },
          {
            path: "settings",
            loadComponent: () =>
              import("./app/settings").then((module) => module.Settings),
            title: "Account.Settings.Title",
          },
          {
            path: "groups",
            loadComponent: () =>
              import("./app/groups").then((module) => module.Groups),
            title: "Groups.Title",
            canDeactivate: [leaveGroups],
            runGuardsAndResolvers: "paramsOrQueryParamsChange",
          },
          {
            path: "categories",
            loadComponent: () =>
              import("./app/categories").then((module) => module.Categories),
            title: "Categories.Title",
            canDeactivate: [leaveCategories],
            runGuardsAndResolvers: "paramsOrQueryParamsChange",
          },
          {
            path: "privacy",
            loadComponent: () =>
              import("./app/privacy").then((module) => module.Privacy),
            title: "Account.Privacy.Title",
          },
          {
            path: "logout",
            loadComponent: () =>
              import("./app/logout").then((module) => module.Logout),
            title: "Logout.Title",
          },
          {
            matcher: metadataRoute,
            title: "Metadata.Title",
            loadComponent: () =>
              import("./app/metadata-editor").then(
                (module) => module.MetadataEditor,
              ),
            canDeactivate: [leaveMetadata],
            runGuardsAndResolvers: "paramsOrQueryParamsChange",
          },
          { path: "**", redirectTo: "dashboard" },
          // Staying on a page after Back returns to its own history entry, so that the next Back goes to
          // the page before it. The router's default writes this page over that one.
        ], withRouterConfig({ canceledNavigationResolution: "computed" })),
      ],
    }),
  )
  .catch((error) => {
    console.error(error);
    // Translation may be what failed, so the message is read from the map directly.
    document.body.textContent = startupFailureMessage(language);
  });
