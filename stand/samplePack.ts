// Test-stand sample pack. Titles are the check sentences used by the TM-L1 measurement
// (checks.json, 24.11.2026), so stand prompts match the measured prompts word for word.
// Page numbers are placeholders for the stand only — a real pack comes from the pack builder.
import type { Pack } from '../src/schema';

export const SAMPLE_PACK: Pack = {
  seat: 'sample-seat',
  car: 'sample-car',
  car_year: 2026,
  seat_edition: 'sample-1',
  car_edition: 'sample-1',
  checks: [
    {
      id: 'c1_tether_hook_on_anchor',
      title: "The car seat's top tether hook is clipped onto the vehicle's top tether anchor (not a cargo hook, not left loose).",
      photo_must_show:
        "The metal top tether hook of the car seat, closed around the vehicle's tether anchor bar or ring (usually marked with an anchor symbol), with the strap leading from the hook toward the car seat.",
      seat_page: 44,
      car_page: 79,
      safety_tag: true,
    },
    {
      id: 'c2_tether_under_headrest',
      title: "The top tether strap passes under the vehicle head restraint, between its two posts (as this vehicle's manual requires).",
      photo_must_show:
        "The vehicle head restraint with both posts and the car seat's tether strap going through the gap below the head restraint, between the posts.",
      seat_page: 45,
      car_page: 80,
      safety_tag: true,
    },
    {
      id: 'c3_lower_anchors_attached',
      title: "The car seat's lower anchor connector is attached to the vehicle's lower anchor bar.",
      photo_must_show:
        'A car seat lower anchor connector (hook or rigid clip on a strap or arm) closed around a metal lower anchor bar in the seat crease.',
      seat_page: 30,
      car_page: 72,
      safety_tag: true,
    },
    {
      id: 'c4_strap_flat',
      title: 'The tether or lower anchor strap shown is lying flat, not twisted.',
      photo_must_show:
        "A clear view of the car seat's tether or lower anchor strap along its length, showing the webbing lying flat with no twist.",
      seat_page: 31,
      car_page: null,
      safety_tag: false,
    },
    {
      id: 'c5_recline_ok',
      title: "The car seat's recline indicator (bubble or line) is within the allowed range.",
      photo_must_show:
        "The car seat's recline indicator up close: the bubble or ball inside the marked allowed zone, or the indicator line level with the ground.",
      seat_page: 22,
      car_page: null,
      safety_tag: true,
    },
    {
      id: 'c6_belt_through_path_buckled',
      title: "The vehicle seat belt goes through the car seat's belt path and is buckled.",
      photo_must_show:
        "The vehicle seat belt passing through the car seat's belt path opening, and the belt's latch plate inserted into the buckle.",
      seat_page: 36,
      car_page: 74,
      safety_tag: true,
    },
    {
      id: 'c7_tether_tight',
      title: 'The top tether strap is pulled tight with no slack.',
      photo_must_show: 'The full run of the tether strap from the car seat to the anchor, straight and taut with no loops or sag.',
      seat_page: 46,
      car_page: null,
      safety_tag: false,
    },
  ],
};
