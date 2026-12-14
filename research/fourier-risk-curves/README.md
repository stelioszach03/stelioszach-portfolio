# Risk Curves for Fourier-Sparse Boolean Models

**Stylianos-Georgios Zacharioudakis and Eleftherios Zacharioudakis** · 2026

Submitted to the Journal of Machine Learning Research (JMLR).

[Manuscript](../../public/documents/fourier-risk-curves.pdf) · [Appendix 1](../../public/documents/fourier-risk-curves-appendix-1.pdf) · [Appendix 2](../../public/documents/fourier-risk-curves-appendix-2.pdf) · [Interactive example](https://stelioszach.com/research/fourier-risk-curves/)

## Two Boolean risk curves on five bits

How much can a fourth Fourier term change the best possible fit? Both examples make at least eight errors with a budget of three terms. With four terms, the first has an exact fit and the second still makes four errors.

The example follows equation (A.1) and Lemma A.1 in [Appendix A of the manuscript](https://stelioszach.com/documents/fourier-risk-curves.pdf#page=29). Rule A uses the first sign and Rule B uses the second.

## Run the check

Run [verify_example.py](verify_example.py) with Python 3.10 or newer. It uses only the standard library and needs no downloads.

```sh
python3 verify_example.py
```

The script checks **9,984 distinct Boolean models** on all 32 equally weighted inputs. A budget permits *at most* that many nonzero Walsh coefficients. Each entry is the minimum number of disagreements divided by 32.

| Target | 1 term | 2 terms | 3 terms | 4 terms |
|---|---:|---:|---:|---:|
| g₀ | 8/32 | 8/32 | 8/32 | 0/32 |
| g₁ | 8/32 | 8/32 | 8/32 | 4/32 |

For input `(t, a, u, b, c)`, the first target is `(-1)^(u + bc)`. It ignores the first two bits. The second is `(-1)^(a + t(a + u) + tbc)`. It equals `(-1)^a` when `t = 0` and the first target when `t = 1`. Only the parity of each exponent matters.

## Why the enumeration is complete

A Walsh character multiplies the signs of a chosen subset of the five bits. The empty subset gives the constant +1. Allowing either overall sign gives **64 signed characters**, including both constants.

For any Boolean sign h, the pointwise square h² is identically one. Each pair of distinct nonzero Fourier coefficients contributes to the coefficient of h² at the XOR of its two frequencies. This contribution must cancel against another pair at the same XOR. The two pairs cannot share a frequency. That rules out supports of size two or three.

With four frequencies, cancellation requires their XOR to be zero. Such a set is an affine plane. Any three distinct frequencies determine the fourth, and each plane contains four triples, giving 4,960 / 4 = **1,240 planes**. Cancellation for all three pairings forces equal coefficient magnitudes and a negative product of their signs. The sum of squared coefficients is one, so each magnitude is 1/2. Conversely, these conditions give h² = 1. Each plane admits eight sign choices, yielding **9,920 four-term models**. Uniqueness of the Walsh expansion prevents double counting.

This finite check covers the two base examples only. It does not verify the general bounds, the randomized restrictions or the high-dimensional experiments in the manuscript.

## Manuscript attribution

© 2026 Stylianos-Georgios Zacharioudakis and Eleftherios Zacharioudakis. The main manuscript carries the authors’ [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) notice. The public copies omit contact details. Their mathematical text and pagination are unchanged.
