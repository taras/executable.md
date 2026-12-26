---
description: 'Ask for a six-digit npm one-time password. Use <BootstrapNpmPackage.OneTimePassword as="otp" />, then pass {otp.code} to a command.'
returns:
  type: object
  properties:
    code: {type: string, pattern: '^[0-9]{6}$'}
  required: [code]
  additionalProperties: false
---

The form accepts one line. What is entered is then checked against the return
declaration above, so a caller receives exactly six digits or nothing at all.

<Elicit as="entered">
  Enter a fresh six-digit npm one-time password. It authorizes reading what the
  package already trusts, the placeholder publish, and the trusted-publisher
  configuration, so generate it now rather than reusing one from a moment ago.

  <Form.Secret
  name="code"
  label="One-time password"
  help="The six digits your authenticator app shows."
  required
/>
</Elicit>

<Return value={entered} />
