# Contributing

Pacer uses [GPL version 3 only](LICENSE). Submit contributions under the same license. For substantial changes, describe the problem in an issue first. Report vulnerabilities through the [security process](SECURITY.md).

## Make a change

1. Set up the project with the [development guide](docs/development.md).
2. Add or update a test for any behavior you change.
3. Run `npm test` and `npm run check:repo`, plus the interface check for the area you changed.
4. Explain the problem, the change and what you could not test.

## Keep these rules

- **Use made-up data.** Never commit real usage, account names, device names, pairing links or screenshots of your own account.
- **Leave sign-in to the official tools.** Pacer must not ask for or store provider credentials.
- **Treat missing data as unknown.** Do not turn it into zero or into spare capacity.
- **Keep agent output advisory.** Do not claim that Pacer enforces a limit.
- **Change agent profiles only with consent.** Keep everything that Pacer did not add.
