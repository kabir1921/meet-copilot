# Technical Capability Notes (current, sample/fictional)

## Real-time data pipelines

We support streaming ingestion (Kafka or cloud-native equivalents) into a
warehouse with sub-minute latency for well-structured event data. This has
been delivered for two prior clients at moderate event volume (under 5k
events/sec). We have not yet run this pattern at very high volume
(100k+ events/sec) - that would need a scoping call before committing to a
number.

## Batch pipelines

Standard batch orchestration (daily/hourly) is our most common delivery
pattern and is well-proven across client engagements.
