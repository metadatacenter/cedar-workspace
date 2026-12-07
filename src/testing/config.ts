import type { Config } from "../app/resource";

/**
 * A deployment's configuration holding the addresses a spec states, and an empty address for each
 * one it leaves out.
 *
 * Specs state only the addresses the code under test reads. A `Config` still needs the rest, and an
 * empty address is falsy, as a missing one is, so code that asks whether an address is configured
 * finds it is not.
 */
export function testConfig(overrides: Partial<Config> = {}): Config {
  return {
    resourceRestAPI: "",
    userRestAPI: "",
    groupRestAPI: "",
    workspaceFrontend: "",
    templateDesignerFrontend: "",
    openViewBase: "",
    dataciteDOIBase: "",
    monitoringFrontend: "",
    ...overrides,
  };
}
