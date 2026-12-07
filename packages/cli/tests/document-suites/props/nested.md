---
props:
  type: object
  properties:
    user:
      type: object
      properties:
        name: { type: string }
      additionalProperties: false
  additionalProperties: false
---

user={props.user.name}
