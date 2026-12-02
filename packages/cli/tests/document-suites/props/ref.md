---
props:
  type: object
  properties:
    count: { $ref: "#/definitions/count" }
    counts:
      type: array
      items: { $ref: "#/definitions/count" }
  definitions:
    count: { type: number }
  additionalProperties: false
---

count={props.count} counts={props.counts}
