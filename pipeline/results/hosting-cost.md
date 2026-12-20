# Decider hosting cost (SageMaker, 20 December 2026)

Measured on one `ml.g6.xlarge` real-time endpoint in us-east-1, using the Strands Decider repository's SageMaker CDK stack (commit `de04a41`) with `StrandsAgents/strands-decider-E4B-gemma4-v2-2611` at revision `1717bca7`. Price: $1.1267 per hour (SageMaker AI pricing page, On-Demand Real-Time Inference, checked 18 December 2026).

## Measured

| Step | Time (UTC) | Duration |
|---|---|---|
| `cdk deploy` started | 22:20:08 | |
| Model copied to S3 (CodeBuild) | 22:32 | 12 min, one-off |
| Endpoint creation started | 22:32:10 | |
| Container started on the GPU | 22:52:56 | |
| Endpoint InService | 22:55:07 | 23 min from creation |
| 400 test comments sent, one at a time | 22:55:07 to 22:57:08 | 120 s (median 298 ms per comment, 221 ms on the server) |
| `cdk destroy` finished | 23:05:48 | |

An earlier attempt on 18 December failed after 31 minutes with `InsufficientInstanceCapacity` and rolled back. The successful run listed `ml.g6e.xlarge` and `ml.g5.xlarge` as fallbacks but got `ml.g6.xlarge`.

GPU and local CPU gave the same topic and type for all 400 comments. Confidence differed by at most 0.022, which changed the gate decision for 2 comments (coverage 301 on GPU, 299 on CPU).

## Monthly cost at 8,000 comments a month

Each batch pays for start-up plus processing (about 0.3 s per comment). Start-up uses the measured 23 minutes; 001's endpoint started in about 10 minutes, shown as the optimistic case.

| Schedule | Batches a month | Billed time a month | Cost a month |
|---|---|---|---|
| Always on | n/a | 720 h | $811 |
| Daily batch, measured 23 min start-up | 30 | about 12.7 h | about $14.30 |
| Daily batch, 10 min start-up | 30 | about 6.2 h | about $7.00 |
| Weekly batch, measured 23 min start-up | 4.3 | about 1.8 h | about $2.00 |

Billed time per batch = start-up + (comments in the batch x 0.3 s). Cost of this experiment: about 34 minutes of endpoint time (about $0.63) plus CodeBuild and S3 for minutes.
