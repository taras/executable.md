# Saturday pickup schedule

The morning counter opens at 10 am. Reserve a one-hour pickup window.

```sh exec silent
printf ready > at-pickup
while [ ! -f release-pickup ]; do sleep 0.05; done
```

<Output>Pickup confirmed for Saturday, 10–11 am.</Output>
