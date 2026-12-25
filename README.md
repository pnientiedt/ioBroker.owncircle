# ioBroker.owncircle

ioBroker adapter for OwnCircle. Makes the members of your own circle available as ioBroker objects:
location, named place, distance from home and more.

OwnCircle is a self-hosted service for sharing locations within a private circle. The adapter only reads:
it loads the state of your circle over HTTPS and then receives every change by push (MQTT over TLS).
It never polls.

## Requirements

- Node.js 22 or newer
- js-controller 6 or newer, admin 7.8.25 or newer
- An OwnCircle server
- Outgoing connections to port 443
- For the pairing by QR code: phone and ioBroker in the same network

## Installation

The adapter is published on npm as [`iobroker.owncircle`](https://www.npmjs.com/package/iobroker.owncircle).
Install it in ioBroker admin with "Install from custom URL" (expert mode) by entering
`iobroker.owncircle@<version>`, or on the command line:

```sh
iobroker url iobroker.owncircle@0.3.0
iobroker add owncircle
```

To update, install the new version the same way and restart the adapter:

```sh
iobroker url iobroker.owncircle@0.3.0
iobroker restart owncircle
```

Each [release](https://github.com/pnientiedt/ioBroker.owncircle/releases) names a version and has the package
attached.

## Pairing with the app

Instead of copying server address and adapter key by hand, let the OwnCircle app hand them over:

1. Open the settings of the running instance and press "Pair with the app".
2. Scan the QR code with the app and confirm there.
3. The app creates an adapter key and sends it to the adapter in your home network. The adapter stores both
   values, restarts and connects.
4. Close the settings **without saving** and open them again to see the new values.

The adapter listens on the pairing port (default 8097) only while a pairing is open: at most 5 minutes, for one
handover and no more than 10 failed attempts. The values are transferred encrypted with a one-time key that
is part of the QR code. Do not share a picture of the code. Only connections from private or loopback
addresses are accepted. If you change the address or the port while a code is shown, that code becomes invalid.

The phone and ioBroker must be in the same network. The code contains the local IPv4 addresses of the host.
Enter "Address of this ioBroker in the home network" if the phone cannot reach the right one that way.

### ioBroker in Docker

Inside a container the adapter cannot find out the address the phone has to use. Either

- enter the address of the Docker host as "Address of this ioBroker in the home network" and publish the pairing
  port (not needed with host networking):

  ```yaml
  services:
    iobroker:
      ports:
        - "8097:8097"
  ```

  The port outside and inside the container must be the same. If you change the pairing port, change both.

- or skip the pairing and enter server address and adapter key by hand. This needs no published port.

## Settings

| Setting                                      | Description                                    | Example                         |
| -------------------------------------------- | ---------------------------------------------- | ------------------------------- |
| Address of this ioBroker in the home network | Local IPv4 address for the QR code, optional   | `192.168.1.10`                  |
| Pairing port                                 | Only open during a pairing                     | `8097`                          |
| Server address                               | Address of your OwnCircle server (`https://`)  | `https://owncircle.example.com` |
| Adapter key                                  | Key that may read one circle, stored encrypted | `oca_<key id>_<secret>`         |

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
- IDs are created from the names. Persons with the same name are numbered (`jane_doe_2`).
- **The ID of a person follows their name.** After a rename the adapter creates the objects under the new ID,
  takes over the values, your settings of the states (`common.custom`, for example recording), the rooms
  and functions and any objects you created below the person, and deletes the old objects. The log names the old and the new ID.
  **Adjust your scripts, aliases and visualisations that use the old ID.** Recorded history stays under the ID
  it was recorded with.
- A numbered ID only changes when that person is renamed. A rename that leads to the same ID, for example other
  capitals, only changes the display name.
- The ID of the circle stays the same when the circle is renamed.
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
A tag `v<version>` runs the tests, publishes the package to npm
([trusted publishing](https://docs.npmjs.com/trusted-publishers), no token) and creates the GitHub release with the
same file. A run that failed half way can be started again.

## Changelog

### 0.3.0

- The object IDs of a person follow their name, also for persons who were renamed earlier. Values, settings of
  the states, rooms and functions move along. **Please adjust scripts that use an old ID**

### 0.2.1

- Published on npm. Install and update with `iobroker url iobroker.owncircle@<version>`; the command with the
  address of the GitHub release did not work

### 0.2.0

- Pairing with the app by QR code: server address and adapter key no longer have to be copied by hand
- **Requires admin 7.8.25 or newer** (before: 7.0.0). Please update admin before installing this version

### 0.1.1

- The log names the reason why the connection failed or was lost, without repeating it over and over
- A pushed message without a position no longer overwrites known values
- A renamed person gets the new name even if the loaded position is older than the known one

### 0.1.0

- Initial version

## License

MIT License, Copyright (c) 2026 Phillip Nientiedt
