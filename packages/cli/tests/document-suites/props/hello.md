---
props:
  type: object
  properties:
    name:
      type: string
      description: Person to greet
    loud:
      type: boolean
      default: false
    count: { type: number }
    tags:
      type: array
      items: { type: string }
  required: [name]
  additionalProperties: false
---

Hello, {props.name}! loud={props.loud} count={props.count} tags={props.tags}
