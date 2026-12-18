import { Injectable, inject } from "@angular/core";
import { I18n } from "./i18n";

declare global {
  interface Window {
    cedarCevcdHostFonts?: boolean;
  }
}

@Injectable({ providedIn: "root" })
export class CevcdLoader {
  private readonly i18n = inject(I18n);
  private pending?: Promise<void>;

  load(): Promise<void> {
    if (customElements.get("cedar-embeddable-value-constraint-designer"))
      return Promise.resolve();
    return (this.pending ||= new Promise<void>((resolve, reject) => {
      const script = document.createElement("script");
      const timer = setTimeout(() => fail(), 30000);
      const detach = () => {
        clearTimeout(timer);
        script.onload = null;
        script.onerror = null;
      };
      const fail = () => {
        detach();
        script.remove();
        this.pending = undefined;
        reject(new Error(this.i18n.t("Errors.EditorUnavailable")));
      };
      script.src =
        "/third_party_components/cedar-embeddable-value-constraint-designer/cedar-embeddable-value-constraint-designer" +
        (window.cedarCevcdHostFonts ? ".host-fonts.js?v=" : ".js?v=") +
        encodeURIComponent(window.cedarCacheControl || "local");
      script.onerror = fail;
      script.onload = () => {
        if (!customElements.get("cedar-embeddable-value-constraint-designer"))
          return fail();
        detach();
        resolve();
      };
      document.head.append(script);
    }));
  }
}
