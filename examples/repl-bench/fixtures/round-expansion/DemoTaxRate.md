```sh exec silent
printf ready > at-tax-rate
while [ ! -f release-tax-rate ]; do sleep 0.05; done
```

<Sleep duration="10s" />
Local tax rate: 8%
