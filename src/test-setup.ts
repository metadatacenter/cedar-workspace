import { TestBed } from "@angular/core/testing";
import { beforeEach } from "vitest";
import hu from "./assets/i18n/hu.json";
import {
  provideWorkspaceTranslations,
  registerWorkspaceTranslations,
} from "./app/i18n";
import { forgetListing } from "./app/listing-return";

registerWorkspaceTranslations("hu", hu);

// jsdom lays nothing out, and so has nothing to scroll.
Element.prototype.scrollIntoView ??= () => undefined;

// Unit tests render English, the fallback language, whatever the host browser
// prefers. A test that needs Hungarian configures its own providers, which
// take precedence over these.
beforeEach(() => {
  // Spec files share one page, and leaving a listing keeps its address there.
  forgetListing();
  TestBed.configureTestingModule({
    providers: provideWorkspaceTranslations("en"),
  });
});
