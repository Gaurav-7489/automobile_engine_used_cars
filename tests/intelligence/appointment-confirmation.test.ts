import { test } from "node:test";
import assert from "node:assert/strict";
import { scheduleAppointment } from "../../apps/intelligence/lib/actions/leads";
import { setNow } from "../../apps/intelligence/lib/clock";
import { buildSeed } from "../../apps/intelligence/lib/state";

test("confirming a website test drive completes its task without affecting other follow-ups", () => {
  setNow("2026-12-05T10:00:00Z");
  try {
    const seed = buildSeed();
    const lead = {
      ...seed.leads[0],
      stage: "New" as const,
      appointment: undefined,
      enquiry: { type: "test_drive" as const },
      tasks: [
        { id: "confirm", title: "Confirm the test drive", dueAt: "2026-12-06T10:30:00Z", done: false },
        { id: "other", title: "Send quote", dueAt: "2026-12-06T11:30:00Z", done: false },
      ],
    };
    const state = { ...seed, leads: [lead] };
    const actor = { sub: "owner", name: "Dealer owner", role: "owner" as const, branchIds: [lead.branchId] };
    const slot = { kind: "Test drive" as const, date: "2026-12-06", time: "16:00", staff: actor.name };
    assert.equal(scheduleAppointment(state, actor, lead.id, { ...slot, time: "24:00" }).ok, false);
    assert.equal(scheduleAppointment(state, actor, lead.id, { ...slot, date: "2027-02-30" }).ok, false);
    const result = scheduleAppointment(state, actor, lead.id, slot);
    assert.ok(result.ok);
    assert.equal(result.lead.stage, "Appointment");
    assert.equal(result.lead.appointment?.at, "2026-12-06T10:30:00.000Z");
    assert.equal(result.lead.tasks[0].doneBy, actor.name);
    assert.equal(result.lead.tasks[1].done, false);
  } finally {
    setNow(null);
  }
});
