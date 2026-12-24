# ioBroker.owncircle

ioBroker adapter for OwnCircle. Makes the members of your own circle available as ioBroker objects:
location, named place, distance from home and more.

OwnCircle is a self-hosted service for sharing locations within a private circle. The adapter only reads:
it loads the state of your circle over HTTPS and then receives every change by push (MQTT over TLS).
It never polls.

## Requirements

- Node.js 22 or newer
- js-controller 6 or newer, admin 7 or newer
- An OwnCircle server and an adapter key for your circle
- Outgoing connections to port 443

## Installation

Each release has a ready-built package attached. Install it in ioBroker admin with "Install from custom URL"
(expert mode), or on the command line:

```sh
iobroker url https://github.com/pnientiedt/ioBroker.owncircle/releases/download/v0.1.1/iobroker.owncircle-0.1.1.tgz
iobroker add owncircle
```

## Settings

| Setting        | Description                                    | Example                         |
| -------------- | ---------------------------------------------- | ------------------------------- |
| Server address | Address of your OwnCircle server (`https://`)  | `https://owncircle.example.com` |
| Adapter key    | Key that may read one circle, stored encrypted | `oca_<key id>_<secret>`         |

## Objects

All states are read-only. The example shows a circle called "Sample Family" with an invented member "Jane Doe".

```
owncircle.0
├─ info.connection          true while changes are received
└─ sample_family
   └─ jane_doe
      ├─ latitude           e.g. 1.2345
      ├─ longitude          e.g. 6.789
      ├─ accuracy           metres, e.g. 12
      ├─ place              name of the place, e.g. "Office"; empty when at none
      ├─ distanceHome       metres in a straight line, 0 at home
      ├─ lastSeen           time of the last report (milliseconds since 1970)
      ├─ battery            percent, e.g. 80
      └─ sharing            whether the person shares their location
```

- Values are `null` as long as they are unknown, for example before the first position or without a home place.
- IDs are created from the name when a person or circle appears first. They stay the same after a rename.
  Persons with the same name are numbered (`jane_doe_2`).
- Someone who leaves the circle is removed together with all their objects.
- Check `lastSeen` if your script depends on current values.

## Connection

If the connection is lost, the adapter tries again after 5, 10, 20 and so on up to 300 seconds.
If the server rejects the adapter key, it logs an error and tries again after 1 hour.
The log names the reason why a connection failed or was lost. A repeated reason is only logged once
(further repetitions at level `debug`) until a connection has lasted for a minute.
Keys, credentials and locations are never written to the log.

## Development

```sh
npm ci
npm run lint
npm run typecheck
npm test
```

`npm test` runs the unit tests, the package tests and the integration test of `@iobroker/testing`.
A tag `v<version>` creates the GitHub release with the package.

## Changelog

### 0.1.1

- The log names the reason why the connection failed or was lost, without repeating it over and over
- A pushed message without a position no longer overwrites known values
- A renamed person gets the new name even if the loaded position is older than the known one

### 0.1.0

- Initial version

## License

MIT License, Copyright (c) 2026 Phillip Nientiedt
