# Changelog

All notable changes, newest first, in the [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) format.
Versions follow [Semantic Versioning](https://semver.org/).

## [0.10.5] - 2026-12-25

**Two things to do when you update:** change the card's type, and re-import the blueprint (both below).

### Changed
- Renamed from **Switcher Boiler Card** (`switcher-boiler-card`), as HACS already has a card by that name. If you had it:
  install this one, change `type: custom:switcher-boiler-card` to `type: custom:switcher-heater-card` on your dashboard, and
  in your theme `--switcher-boiler-…` to `--switcher-heater-…`. Then remove the old one.
- Problems look the same everywhere on the card: amber needs you or isn't responding, red stopped or failed.
- History says "App or button" for a run started outside Home Assistant.
- A setting of the wrong kind shows as the card's error, with its name and what it should be.

### Added
- A one-time program that didn't run stays in the list for a day and says why, with **Set a new time**. Before, it was
  removed without a word. This needs the new blueprint: Settings → Automations & scenes → Blueprints → ⋮ → Re-import.
- In the Home Assistant phone app the wheel ticks at every 15 minutes, and vibrates when you take hold of it, on Off, when
  a command is sent, and when the boiler answers or doesn't.
- The middle says "Tap to stop" while a timer runs.

### Fixed
- The program sheet can be dragged down to close, and a drag no longer moves the page behind.

## [0.10.2] - 2026-12-24

### Fixed
- Switching several program runs on or off in quick succession no longer undoes one of them.
- Blueprint: a program no longer starts the boiler twice, with a false "didn't start" alert, when
  the Switcher reports its shutdown time slowly after a start from off. Re-import the blueprint
  (Settings → Automations & scenes → Blueprints → ⋮ → Re-import) to get this fix.

## [0.10.1] - 2026-12-23

First public version.

### Added
- Timer wheel (one round is 60 minutes, drag past it for up to 150), quick timers and a centre button.
- Auto-off setting of the Switcher.
- Weekly and one-time programs, stored as schedule helpers with a label, run by the
  `Switcher programs` blueprint in `blueprints/automation/`.
- History tab: runs of the last 10 days (scheduled, manual, outside Home Assistant), heating time,
  energy and cost for today, the last 7 days and this month.
- Visual editor, stub config and sections-view grid options.
