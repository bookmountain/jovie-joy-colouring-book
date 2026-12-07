import { beforeEach, describe, expect, test, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import AdminAnalyticsPage from "@/app/admin/analytics/page";

const trafficMock = vi.fn();

vi.mock("@/lib/adminApi", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/adminApi")>();
  return { ...actual, adminTraffic: (...args: unknown[]) => trafficMock(...args) };
});

const report = {
  configured: true,
  error: null,
  days: 7,
  from: "2026-12-01",
  to: "2026-12-07",
  visits: 25,
  pageViews: 76,
  daily: [
    { date: "2026-12-06", visits: 9, pageViews: 12 },
    { date: "2026-12-07", visits: 6, pageViews: 30 },
  ],
  topPages: [{ label: "/pages/freebies", count: 19 }],
  sources: [
    { label: "l.instagram.com", count: 7 },
    { label: "", count: 14 },
  ],
  countries: [{ label: "AU", count: 56 }],
  devices: [{ label: "mobile", count: 50 }],
  freebieSignups: 6,
  newSubscribers: 4,
  paidOrders: 1,
  revenueCents: 1299,
};

beforeEach(() => {
  trafficMock.mockReset().mockResolvedValue(report);
});

describe("admin analytics page", () => {
  test("shows real visitors, what they did and where they came from", async () => {
    render(<AdminAnalyticsPage />);

    expect(await screen.findByText("25")).toBeTruthy();
    expect(screen.getByText("76")).toBeTruthy();
    expect(screen.getByText("6")).toBeTruthy();
    expect(screen.getByText("$12.99")).toBeTruthy();
    expect(screen.getByText("Instagram")).toBeTruthy();
    expect(screen.getByText("Direct / unknown")).toBeTruthy();
    expect(screen.getByText("Australia")).toBeTruthy();
    expect(screen.getByText("/pages/freebies")).toBeTruthy();
    expect(screen.getAllByText(/bots/i).length).toBeGreaterThan(0);
  });

  test("switching range reloads with that many days", async () => {
    render(<AdminAnalyticsPage />);
    await screen.findByText("25");

    fireEvent.click(screen.getByRole("button", { name: "30 days" }));

    await waitFor(() => expect(trafficMock).toHaveBeenLastCalledWith(30));
  });

  test("explains how to switch it on when Cloudflare is not configured", async () => {
    trafficMock.mockResolvedValue({ ...report, configured: false, visits: 0, daily: [] });
    render(<AdminAnalyticsPage />);

    expect(await screen.findByText(/CloudflareAnalytics__ApiToken/)).toBeTruthy();
    // Signups still come from our own database.
    expect(screen.getByText("6")).toBeTruthy();
  });
});
