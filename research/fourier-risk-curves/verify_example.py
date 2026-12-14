"""Check the two five-bit examples from Appendix A, Lemma A.1."""

from itertools import combinations, product

POINTS = tuple(product((0, 1), repeat=5))
N = len(POINTS)


def targets():
    # The first sign ignores t and a. Both signs use the same 32 inputs.
    first, second = [], []
    for t, a, u, b, c in POINTS:
        first.append((-1) ** (u + b * c))
        second.append((-1) ** (a + t * (a + u) + t * b * c))
    return first, second


def candidates():
    # Input and frequency indices are five-bit integers in the same bit order.
    walsh = [tuple((-1) ** (w & x).bit_count() for x in range(N)) for w in range(N)]
    for column in walsh:
        yield 1, column
        yield 1, tuple(-v for v in column)

    for a, b, c, d in combinations(range(N), 4):
        if a ^ b ^ c ^ d:  # Exactly the affine planes have XOR zero.
            continue
        rows = tuple(zip(walsh[a], walsh[b], walsh[c], walsh[d]))
        for p, q, r in product((-1, 1), repeat=3):
            s = -p * q * r  # The four coefficient signs must multiply to -1.
            yield 4, tuple((p * x + q * y + r * z + s * w) // 2 for x, y, z, w in rows)


def verify():
    examples = targets()
    minima = [[N] * 4 for _ in examples]
    counts = {1: 0, 4: 0}
    for terms, candidate in candidates():
        if len(candidate) != N or not set(candidate) <= {-1, 1}:
            raise ValueError("Invalid candidate truth table")
        counts[terms] += 1
        for target, best in zip(examples, minima):
            errors = sum(x != y for x, y in zip(candidate, target))
            for budget in range(terms, 5):
                best[budget - 1] = min(best[budget - 1], errors)

    if counts != {1: 64, 4: 9920} or minima != [[8, 8, 8, 0], [8, 8, 8, 4]]:
        raise ValueError(f"Unexpected counts or curves: {counts}, {minima}")
    return counts, minima


if __name__ == "__main__":
    counts, curves = verify()
    print(f"Checked {sum(counts.values()):,} Boolean models on {N} inputs.")
    print("Budget       1   2   3   4")
    for name, curve in zip(("g0", "g1"), curves):
        print(f"{name} errors " + "".join(f"{errors:4d}" for errors in curve))
