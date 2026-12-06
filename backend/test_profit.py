"""Run:  python test_profit.py     (no database or server needed)"""
from profit import expected_profit, break_even_default_prob

def check(name, got, want):
    ok = got == want
    print(("PASS" if ok else "FAIL"), name, "->", got, "" if ok else f"(expected {want})")
    assert ok

# 1. Worked example, 10% rate (returning customer): Rs 5,00,000, 36 months, 20% default chance.
#    interest = 5,00,000 x 10% x 3 = 1,50,000 ; loss on default = 5,00,000 x 0.5 = 2,50,000
#    profit   = 0.80 x 1,50,000 - 0.20 x 2,50,000 = 1,20,000 - 50,000 = 70,000
r = expected_profit(500_000, 36, 10, 0.20)
check("10% example: interest", r["interest_earned"], 150_000)
check("10% example: loss on default", r["loss_on_default"], 250_000)
check("10% example: expected profit", r["expected_profit"], 70_000)

# 2. Same loan at the 18% new-customer rate: interest = 5,00,000 x 18% x 3 = 2,70,000
#    profit = 0.80 x 2,70,000 - 0.20 x 2,50,000 = 2,16,000 - 50,000 = 1,66,000
r = expected_profit(500_000, 36, 18, 0.20)
check("18% example: interest", r["interest_earned"], 270_000)
check("18% example: expected profit", r["expected_profit"], 166_000)

# 3. Nobody defaults -> the bank keeps all the interest.
check("0% default = full interest", expected_profit(500_000, 36, 18, 0.0)["expected_profit"], 270_000)

# 4. Everybody defaults -> the bank loses the assumed share of the loan (any rate).
check("100% default = full loss", expected_profit(500_000, 36, 18, 1.0)["expected_profit"], -250_000)

# 5. A risky loan (60% default chance) at 18% is expected to lose money: 0.4 x 2,70,000 - 0.6 x 2,50,000
check("risky loan is negative", expected_profit(500_000, 36, 18, 0.60)["expected_profit"], -42_000)

# 6. Break-even default chance = interest / (interest + loss).  10% -> 37.5%, 18% -> 51.9%
check("break-even at 10%", round(break_even_default_prob(500_000, 36, 10), 3), 0.375)
check("break-even at 18%", round(break_even_default_prob(500_000, 36, 18), 3), 0.519)

# 7. Bad input is refused.
for bad in [dict(default_prob=1.2), dict(default_prob=-0.1), dict(loan_amount=0)]:
    args = dict(loan_amount=500_000, term_months=36, rate=18, default_prob=0.2); args.update(bad)
    try:
        expected_profit(**args); raise SystemExit("FAIL: bad input accepted " + str(bad))
    except ValueError:
        print("PASS bad input refused", bad)
print("\nAll tests passed.")
