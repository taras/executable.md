# Sales tax calculation

Taxable amount: $20.00

Tax rate: 8%

```sh exec silent
printf ready > at-calculate-tax
while [ ! -f release-calculate-tax ]; do sleep 0.05; done
```

<Output>Sales tax: $1.60</Output>
