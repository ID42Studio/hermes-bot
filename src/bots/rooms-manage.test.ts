import { describe, expect, it } from "vitest";
import {
  contextProblem,
  editedRoster,
  peerInviteParams,
  peerMember,
  peerRegisterParams,
  roomContext,
  roomContextParams,
  roomLink,
  roomMember,
  rosterProblem,
  rosterRow,
  type RoomMember,
  type RoomSummary,
} from "./rooms";

const DIGEST = "a".repeat(64);
const catalog = { installation_id: "install:homelab", catalog_digest: DIGEST };

function seats(...names: string[]): RoomMember[] {
  return names.map((name) => roomMember({ name }));
}

describe("room roster edit", () => {
  it("keeps the members left on, in order, then adds new bots", () => {
    const current = seats("ana", "bia", "caio");
    const next = editedRoster(current, new Set(["ana", "caio"]), [
      { name: "duda", display_name: "Duda" },
    ]);
    expect(next.map((member) => member.member_id)).toEqual(["ana", "caio", "duda"]);
    expect(next[2]).toMatchObject({ profile: "duda", handle: "duda", display_name: "Duda" });
  });

  it("does not seat a bot twice or reuse a peer's handle", () => {
    const peer = peerMember(seats("ana"), {
      gateway: "Homelab",
      profile: "atlas",
      label: "Atlas",
      catalog,
    });
    const current = [...seats("ana"), { ...peer, handle: "bia" }];
    const next = editedRoster(current, new Set(current.map((m) => m.member_id)), [
      { name: "ana" },
      { name: "bia" },
    ]);
    expect(next).toHaveLength(3);
    expect(next[2]).toMatchObject({ profile: "bia", member_id: "bia", handle: "bia-2" });
  });

  it("counts 2 to 6 seats", () => {
    expect(rosterProblem(seats("a"))).toBe("count");
    expect(rosterProblem(seats("a", "b"))).toBeNull();
    expect(rosterProblem(seats("a", "b", "c", "d", "e", "f", "g"))).toBe("count");
  });

  it("sends only the fields validate_roster accepts", () => {
    const row = rosterRow({ ...roomMember({ name: "ana" }), extra: 1 } as RoomMember);
    expect(Object.keys(row).sort()).toEqual(["display_name", "handle", "member_id", "profile"]);
  });
});

describe("room context and lead", () => {
  it("reads routing only from a gateway that reports one", () => {
    expect(roomContext({ purpose: "p", notes: "n" })).toMatchObject({
      routing: "everyone",
      routable: false,
    });
    expect(roomContext({ routing: "lead", lead_member_id: "ana" })).toMatchObject({
      routing: "lead",
      lead_member_id: "ana",
      routable: true,
    });
    expect(roomContext({ routing: "weird" }).routing).toBe("everyone");
  });

  it("always sends an event id, and routing only when the gateway knows it", () => {
    const old = roomContextParams(roomContext({ purpose: "p", notes: "n" }), "e1");
    expect(old).toEqual({ event_id: "e1", purpose: "p", notes: "n" });
    const lead = roomContextParams(
      { purpose: "", notes: "", routing: "lead", lead_member_id: "ana", routable: true },
      "e2",
    );
    expect(lead).toMatchObject({ routing: "lead", lead_member_id: "ana" });
    const everyone = roomContextParams(
      { purpose: "", notes: "", routing: "everyone", lead_member_id: "ana", routable: true },
      "e3",
    );
    expect(everyone.lead_member_id).toBe("");
  });

  it("needs a lead for lead routing", () => {
    expect(
      contextProblem({
        purpose: "",
        notes: "",
        routing: "lead",
        lead_member_id: "",
        routable: true,
      }),
    ).toBe("lead");
  });
});

describe("bot of another gateway", () => {
  const room: RoomSummary = {
    room_id: "room-1",
    name: "Sala",
    members: seats("ana", "atlas"),
    revision: 3,
    authority_gateway_id: "install:home",
    authority_epoch: 2,
  };

  it("pins the seat to the lender's catalog with ids the room does not use", () => {
    const seat = peerMember(room.members, {
      gateway: "Homelab Ç",
      profile: "atlas",
      label: "Atlas",
      catalog,
    });
    expect(seat.target).toEqual({
      kind: "peer",
      peer_id: "homelab-c",
      installation_id: "install:homelab",
      profile: "atlas",
      capability_digest: DIGEST,
    });
    expect(seat.member_id).toBe("homelab-c.atlas");
    expect(seat.handle).toBe("atlas-2");
  });

  it("reads room_link and keeps the reason when lending is off", () => {
    expect(roomLink({ enabled: false, reason: "endpoint_required" })).toEqual({
      enabled: false,
      reason: "endpoint_required",
      catalog: null,
    });
    expect(roomLink({ enabled: true, catalog }).enabled).toBe(true);
    expect(roomLink({ enabled: true }).enabled).toBe(false);
  });

  it("scopes the invite to the room's authority and binds the answer at home", () => {
    const seat = peerMember(room.members, {
      gateway: "homelab",
      profile: "atlas",
      label: "",
      catalog,
    });
    expect(peerInviteParams(room, seat)).toEqual({
      profile: "atlas",
      room_id: "room-1",
      member_id: seat.member_id,
      home_install_id: "install:home",
      authority_gateway_id: "install:home",
      authority_epoch: 2,
    });
    const invitation = {
      grant: "g",
      target_profile: "atlas",
      catalog,
      endpoint: { url: "https://x" },
    };
    expect(peerRegisterParams("room-1", seat, invitation)).toEqual({
      room_id: "room-1",
      member_id: seat.member_id,
      target_url: "https://x",
      target_profile: "atlas",
      grant: "g",
      catalog,
    });
    expect(() => peerRegisterParams("room-1", seat, {})).toThrow();
  });
});
