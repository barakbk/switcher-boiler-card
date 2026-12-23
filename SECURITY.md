# Security

Please report a security problem privately, through GitHub's
[private vulnerability reporting](https://github.com/barakbk/switcher-boiler-card/security/advisories/new),
not in a public issue. Reports are answered first, before other issues.

The card runs in the Home Assistant frontend with the signed-in user's rights. It loads nothing
from the network, and it never renders text from Home Assistant as HTML.
