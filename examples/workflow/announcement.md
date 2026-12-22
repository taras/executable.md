---
props:
  product:
    type: string
---

# Announce {props.product}

<File path="announcement.md">{props.product} is ready.</File>

<Elicit schema={{ type: "object", properties: { approved: { type: "boolean" } }, required: ["approved"], additionalProperties: false }} as="review">
Publish the announcement for {props.product}?
</Elicit>

<File path="announcement.md" as="announcement" />

Approved: {review.approved}

{announcement}
