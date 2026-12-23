# Changelog

All notable changes, newest first, in the [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) format.
Versions follow [Semantic Versioning](https://semver.org/).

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
