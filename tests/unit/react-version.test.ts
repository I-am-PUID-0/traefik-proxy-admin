import { expect, it } from "vitest";
import { version as reactVersion } from "react";
import { version as reactDomVersion } from "react-dom";

it("resolves matching React and React DOM runtime versions", () => {
  expect(reactDomVersion).toBe(reactVersion);
});
