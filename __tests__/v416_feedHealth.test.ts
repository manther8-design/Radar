import { feedErrorHint } from "@/components/FeedHealth";
describe("v4.16 feed health", () => {
  it("translates Alpaca relay errors", () => {
    expect(feedErrorHint("Alpaca 406: connection limit exceeded")).toContain("جهاز أو برنامج آخر");
    expect(feedErrorHint("Alpaca 402: auth failed")).toContain("غير صحيحة");
    expect(feedErrorHint(undefined)).toBeNull();
  });
});
