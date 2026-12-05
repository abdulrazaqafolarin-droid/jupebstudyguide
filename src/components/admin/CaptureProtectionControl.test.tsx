import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import CaptureProtectionControl from "@/components/admin/CaptureProtectionControl";

const mocks = vi.hoisted(() => ({
  user: { email: "owner@rutex.test" as string | null },
  getSetting: vi.fn(),
  updateSetting: vi.fn(),
  applyNative: vi.fn(),
}));

vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({ user: mocks.user.email ? { email: mocks.user.email } : null }),
}));

vi.mock("@/lib/adminEmail", () => ({
  isEstablishedAdminAccount: (email?: string | null) => email?.toLowerCase() === "owner@rutex.test",
}));

vi.mock("@/lib/captureProtection", () => ({
  getCaptureProtectionEnabled: mocks.getSetting,
  updateCaptureProtectionEnabled: mocks.updateSetting,
  applyNativeCaptureProtection: mocks.applyNative,
}));

describe("CaptureProtectionControl", () => {
  beforeEach(() => {
    mocks.user.email = "owner@rutex.test";
    mocks.getSetting.mockReset().mockResolvedValue(true);
    mocks.updateSetting.mockReset().mockResolvedValue(undefined);
    mocks.applyNative.mockReset().mockResolvedValue(undefined);
  });

  it("loads and displays the persisted global setting", async () => {
    render(<CaptureProtectionControl />);

    expect(await screen.findByText("Protection is ON")).toBeInTheDocument();
    expect(screen.getByRole("switch", {
      name: "Enable screenshot and screen recording protection",
    })).toHaveAttribute("aria-checked", "true");
    expect(mocks.getSetting).toHaveBeenCalledTimes(1);
  });

  it("lets the established owner admin turn protection off globally", async () => {
    render(<CaptureProtectionControl />);

    const toggle = await screen.findByRole("switch", {
      name: "Enable screenshot and screen recording protection",
    });
    fireEvent.click(toggle);

    await waitFor(() => {
      expect(mocks.updateSetting).toHaveBeenCalledWith(false);
      expect(mocks.applyNative).toHaveBeenCalledWith(false);
    });
    expect(await screen.findByText("Protection is OFF")).toBeInTheDocument();
  });

  it("does not render for any non-admin account", () => {
    mocks.user.email = "student@rutex.test";
    const { container } = render(<CaptureProtectionControl />);

    expect(container).toBeEmptyDOMElement();
    expect(mocks.getSetting).not.toHaveBeenCalled();
  });
});
