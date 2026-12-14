# MTA-Scan | NYC subway monitor

## Coverage beyond the original study

[Compare 19 additional lines](https://stelioszach.com/demos/mta-scan/?view=network#results). The extension selects between a historical platform median, the last reading and a blend. This adds 908 route-platform pairs to the original 214, with a separate prospective ledger. Actual coverage depends on the latest feed. At 30 minutes, the median slightly beat the validation-selected rule on the historical test.

[Check vehicle stop reports](https://stelioszach.com/demos/mta-scan/?view=stops#results). For 131,542 of 187,536 eligible pairs we could match both trips to later STOPPED_AT reports. The median absolute difference in estimated and reported gaps was 41 seconds. Vehicle timestamps while stopped do not identify the exact instant of arrival. These paired estimates are a different measurement from the 15- and 30-minute model forecasts.

[Live workspace](https://stelioszach.com/demos/mta-scan/) · [Deployed API and interface](../demo-services/mta-scan) · [Collection and evaluation workers](https://github.com/stelioszach03/NYC-Subway-Anomaly-Detection)

## See one forecast, then inspect the whole test

Open the [historical map](https://stelioszach.com/demos/mta-scan/?view=history) at Fulton St. At 8 AM on December 12 the gap was 8m 56s. The model estimated 7m 37s for 8:30. The later feed showed 7m 42s. This particular estimate was reconstructed offline. Select another platform, move through the day, or choose **Next notice**. Coverage gaps appear explicitly.

[![Historical map at Fulton Street, including the later estimate. Map © Mapbox © OpenStreetMap contributors.](../public/assets/mta-history-20261213.jpg)](https://stelioszach.com/demos/mta-scan/?view=history)

The [station benchmark](https://stelioszach.com/demos/mta-scan/?view=stations#results) compares ten methods on 214 directional platforms across lines 1, 4, 7 and L. Training, validation, calibration and testing cover consecutive periods of 42, 7, 7 and 14 days. Each pair uses a usable origin and an outcome in the same partition. All predictions concern the gap between estimated arrivals in a later feed snapshot. We did not observe passenger waits or actual train passages.

| Horizon | Common test pairs | Historical median MAE | Adaptive Graph WaveNet MAE | Days with lower error than the median |
|---|---:|---:|---:|---:|
| 15 minutes | 805,102 | 116.76 s | 97.53 s | 14 of 14 |
| 30 minutes | 803,568 | 116.87 s | 112.67 s | 7 of 14 |

[Technical report](../demo-services/mta-scan/static/data/mta-scan-study.pdf) · [Code and CPU replay](https://github.com/stelioszach03/NYC-Subway-Anomaly-Detection/tree/main/research/graph) · [Data and weights](https://github.com/stelioszach03/NYC-Subway-Anomaly-Detection/tree/main/artifacts/platform-study)

### What the live system can verify

Each five-minute cycle issues estimates for eligible platforms and saves them before the outcome. The station view shows a 30-minute interval, the historical frequency of exceeding a local threshold and a capped estimate of time back below the current threshold, when relevant. It withholds stale forecasts. Expand **Live forecast results** for paired outcomes, pending observations and missing targets for both horizons. A [separate ledger](https://stelioszach.com/demos/mta-scan/?view=recorded#results) shows a sample of 189 earlier line forecasts saved before their targets.

The current observation scorer now uses only past platform history and known context for the expected gap. It scores a whole timestamp before updating the model. In a [second two-day check](https://github.com/stelioszach03/NYC-Subway-Anomaly-Detection/tree/main/artifacts/platform-study/scorer), changing the current gap did not change any of 9,022 expectations. Live anomaly explanations show each contribution to the score.

### A negative result

Using the highest mean large-gap risk to choose one of the four lines matched 1 of 31 new-notice intervals. The historical-rate ranking matched 6. Incomplete receipt coverage excluded 69 intervals. [The notice panel](https://github.com/stelioszach03/NYC-Subway-Anomaly-Detection/tree/main/artifacts/platform-study/notices) distinguishes creation and first receipt. Messages cannot establish which stations experienced an incident. The workspace keeps official notices, observed estimates, forecasts and constructed scenarios separate.

## Problem and delivery

A useful live transit ML interface must distinguish fresh source data, model outputs, official service messages and missing information. It must also keep collecting and serving within a fixed CPU and disk budget.

I built the GTFS-Realtime ingestion workers, FastAPI service, native Mapbox workspace, snapshot export, bounded historical archive and autonomous temporal evaluation. An independent collector now preserves official subway service alerts and their revisions; the UI filters the currently active messages by route. The website does not turn a request into a training job or an upstream data fetch.

## Engineering decisions

| Decision | Why it matters |
| --- | --- |
| Record response-availability timestamps and source timestamps separately | A response that finishes after a forecast decision cannot leak into that earlier feature window. |
| Preserve raw snapshots, hashes, failed polls and immutable completed-day exports | Later analysis can inspect provenance and actual coverage, including missing or stale data. |
| Choose fixed platform cohorts on training data and use chronological splits with a 30-minute purge | Comparisons use consistent targets and separate fitting, selection and held-out evaluation. |
| Compare persistence, seasonal and incremental linear models; select on validation only | Additional model complexity must earn promotion, and the held-out set does not choose the model. |
| Run offline workers independently of the public API | The live interface stays responsive while collection and evaluation follow resource limits. |
| Publish only bounded, allowlisted summaries through read-only mounts | The web process cannot access raw archives or initiate model computation. |
| Restore baseline windows from bounded retained observations at startup | Restarts recover up to 100,000 recent rows / 8,192 keys, with 24 values per key, without retraining or rewriting stored scores. |
| Enforce freshness and expiry in the worker, API and browser | A fresh status wrapper cannot revive a model evaluation older than six hours. |
| Archive official service messages independently | Official alerts provide context and prospective weak-label material without being confused with anomaly scores or invented ground truth. |

## Earlier line-level comparisons

Across four historical tests, averaging the current estimated gap with the previous day's equivalent gave 153.08 seconds mean absolute error at 30 minutes, compared with 169.47 for the deployed method. At 15 minutes the errors were 145.46 and 155.50 seconds. The blend improved the pooled results but lost on some lines and one 15-minute test period. A separate ledger records both forecasts before the target arrives. [Six methods and matched samples](https://github.com/stelioszach03/NYC-Subway-Anomaly-Detection/tree/main/artifacts/gap-comparison)

A separate ranking model picked three lines every half hour. In 31 eligible test intervals, 18 of 93 picks matched a new service notice, compared with 15 for the historical-rate reference. The remaining 70 half hours lacked sufficient alert coverage. The first receipt of a notice cannot establish when a disruption began. [Frozen study protocol](https://github.com/stelioszach03/NYC-Subway-Anomaly-Detection/blob/main/docs/NOTICE_STUDY.md)

## Earlier evidence

The [November 7 coverage audit](https://github.com/stelioszach03/NYC-Subway-Anomaly-Detection/blob/main/docs/COLLECTION_COVERAGE.md) verified 44/44 daily exports against their hashes and row counts. The rolling evaluation covered 28 days, 8,060 five-minute windows and 45 stable route/direction groups, with 99.44% complete/fresh windows at that snapshot.

Held-out aggregate MAE was 146.33 seconds for persistence versus 198.18 seconds for the linear model at 15 minutes, and 166.04 versus 227.40 seconds at 30 minutes. The validation-selected pipeline stayed close to persistence. Keeping this negative comparison visible is part of the system's model-selection discipline.

The alert collector's first deployment received 213 official messages, of which 31 had active periods at that receipt. Those are a dated operational check, not a performance score. The [alert collection protocol](https://github.com/stelioszach03/NYC-Subway-Anomaly-Detection/blob/main/docs/SERVICE_ALERTS.md) records its retention, timing, validation and deployment contract.

## Validation and operation

Offline checks cover duplicate trip identities, source freshness, temporal leakage, fixed-cohort comparison, immutable exports, recovery, archive retention and API validation. New alert checks exercise raw snapshot recovery, revision deduplication, failed/malformed/oversized responses, future planned work, source and browser expiry, text escaping, route filtering and preserved expansion state. A second regression reproduced loss of station baselines after restart; bounded history recovery now seeds those windows without replaying model training. A regression first reproduced publication of forecasts from an evaluation older than six hours; the API and browser now reject that condition.

Deployment uses supervised Linux services, independent storage namespaces, constrained memory/CPU, atomic summary publication and a recoverable backup of changed demo files. API health and actual scheduled collection are checked after deployment.

## Scope

The forecast target is a future feed-predicted arrival-spacing proxy, not realized train headway or passenger wait time. Official service messages may be delayed, revised or spatially broad. Incident-level accuracy needs a frozen label/matching protocol and prospective held-out observations; the new alert archive does not invent prior history. The separate constructed replay remains explicitly labelled. This is a deployed engineering prototype, not an MTA-endorsed operational service or uptime guarantee.
