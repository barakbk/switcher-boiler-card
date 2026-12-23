# Switcher Boiler Card

A Home Assistant dashboard card for a [Switcher](https://www.home-assistant.io/integrations/switcher_kis/)
water heater (boiler). Everything runs locally through Home Assistant: no cloud, no extra network calls.

<img src="images/card.png" alt="The card: a timer wheel showing 34:59 left, quick timers, power and auto-off readings, and two weekly programs" width="380">

- **Timer wheel**: drag to set how long the boiler runs. One round is 60 minutes; keep going for up
  to 150 (the Switcher's longest timer). The centre button starts or stops it.
- **Quick timers**: one tap for 15, 30, 45 or 60 minutes (configurable).
- **Auto-off**: the Switcher's own safety limit, shown and editable.
- **Programs**: weekly or one-time runs. The card creates and edits them as schedule helpers; a
  blueprint automation starts the boiler when one begins.
- **History**: the last 10 days of runs, marked as scheduled, manual or started outside Home
  Assistant (the Switcher app or its button), with heating time, energy and cost for today, the
  last 7 days and this month.

## Requirements

- Home Assistant 2026.7 or newer.
- The [Switcher integration](https://www.home-assistant.io/integrations/switcher_kis/) with a water heater.
- For programs: the `Switcher programs` blueprint in this repository (below).

## Install

### HACS

1. HACS → ⋮ → **Custom repositories** → add `https://github.com/barakbk/switcher-boiler-card`, type **Dashboard**.
2. Install **Switcher Boiler Card**, then reload the browser.

### By hand

1. Download `switcher-boiler-card.js` from the [latest release](https://github.com/barakbk/switcher-boiler-card/releases/latest)
   into `config/www/`.
2. Settings → Dashboards → ⋮ → **Resources** → add `/local/switcher-boiler-card.js` as a JavaScript module.

## Add the card

Edit a dashboard → **Add card** → **Switcher boiler**. It picks your first Switcher; change it in the
visual editor if you have more than one. In YAML:

```yaml
type: custom:switcher-boiler-card
entity: switch.water_heater
```

## Programs

Programs are [schedule helpers](https://www.home-assistant.io/integrations/schedule/) with the label
`boiler_program`. The card creates them (and the label) for you. To make them run:

1. Add the blueprint
   [`blueprints/automation/switcher_programs.yaml`](blueprints/automation/switcher_programs.yaml):
   Settings → Automations & scenes → Blueprints → **Import blueprint**, and paste the file's URL.
   (If the repository isn't public, copy the file to `config/blueprints/automation/switcher/` with
   the File editor or Samba add-on instead, then reload automations.)
2. Create an automation from it, pick your boiler, and name it **Boiler run programs**. The card
   checks that automation (`automation.boiler_run_programs`) and warns you if it is missing or off.
   With another name, set `automation:` in the card.

The automation starts the boiler with the Switcher's own timer, so the run ends on time even if Home
Assistant restarts. It never shortens a run that is already going, and after a restart it catches up
on a program whose start it missed.

Creating, editing and deleting programs needs an admin user (Home Assistant's schedule API is
admin-only). Other users see the programs and can use the timer.

A one-time run is removed once it has finished (the whole schedule helper, if nothing else is in
it), when an admin has the card open. Only schedules with the program label are touched.

## Options

| Option | Default | What |
|---|---|---|
| `entity` | first Switcher | The Switcher's `switch` entity. Its sensors are found through its device. |
| `title` | the switch's name | Card title. |
| `center_minutes` | `60` | What the centre button starts, 1–150 minutes. |
| `presets` | `[15, 30, 45, 60]` | Quick timers, in minutes (0–150). |
| `anchors` | `[0, 15, 30, 45, 60]` | Where the wheel snaps, in minutes on one round (0–60). |
| `show_programs` | `true` | Show programs. |
| `show_history` | `true` | Show the History tab. |
| `program_label` | `boiler_program` | The label that marks schedule helpers as programs. Use the same one in the blueprint. |
| `automation` | `automation.boiler_run_programs` | The automation that runs the programs. |
| `price` | the one sensor priced per kWh | Electricity price per kWh, for costs in History. |

## Theming

The card uses your Home Assistant theme. To change its colours:

| Variable | What |
|---|---|
| `--switcher-boiler-accent` | Wheel and heating colour |
| `--switcher-boiler-scheduled-color` | Scheduled runs in History |
| `--switcher-boiler-manual-color` | Manual runs |
| `--switcher-boiler-outside-color` | Runs started outside Home Assistant |

## Development

```sh
npm ci
npm test          # unit tests
npm run typecheck
npm run build     # dist/switcher-boiler-card.js
```

This repository is exported from a private one where the card is developed and tested against a
real home; issues and pull requests here are welcome, and accepted changes are carried back there.

## License

MIT
