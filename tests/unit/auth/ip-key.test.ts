import { describe, expect, test } from "vitest";
import { ipBanKey } from "@/domain/auth/ip-key";

describe("ipBanKey", () => {
  test("an IPv6 address counts as its /64 network", () => {
    expect(ipBanKey("2001:db8:1:2::5")).toBe("2001:db8:1:2::/64");
    expect(ipBanKey("2001:db8:1:2:aaaa:bbbb:cccc:dddd")).toBe("2001:db8:1:2::/64");
    expect(ipBanKey("2001:db8:1:3::5")).toBe("2001:db8:1:3::/64");
  });

  test("expanded, compressed and upper-case forms of one /64 give the same key", () => {
    expect(ipBanKey("2001:0DB8:0001:0002:0000:0000:0000:0001")).toBe("2001:db8:1:2::/64");
    expect(ipBanKey("2001:0db8:0001:0002:0000:0000:0000:0000")).toBe("2001:db8:1:2::/64");
    expect(ipBanKey("2001:db8:0:0:1::1")).toBe("2001:db8::/64");
    expect(ipBanKey("2001:0:0:5::1")).toBe("2001:0:0:5::/64");
    expect(ipBanKey("::1")).toBe("::/64");
    expect(ipBanKey("fe80::1%eth0")).toBe("fe80::/64");
  });

  test("a key is its own key", () => {
    expect(ipBanKey("2001:db8:1:2::/64")).toBe("2001:db8:1:2::/64");
    expect(ipBanKey("2001:0db8:0001:0002::/64")).toBe("2001:db8:1:2::/64");
  });

  test("IPv4 stays the full address, also when written as IPv4-mapped IPv6", () => {
    expect(ipBanKey("192.0.2.1")).toBe("192.0.2.1");
    expect(ipBanKey("::ffff:192.0.2.1")).toBe("192.0.2.1");
    expect(ipBanKey("::FFFF:c000:201")).toBe("192.0.2.1");
    expect(ipBanKey("0:0:0:0:0:ffff:192.0.2.1")).toBe("192.0.2.1");
  });

  test("anything that is not an address is left as it is", () => {
    expect(ipBanKey("unknown")).toBe("unknown");
  });
});
