"""
LoanLens - expected profit of a loan  (no new ML model, just a formula on top of the risk model)

IN PLAIN WORDS (for the viva)
    A loan can end two ways:
      1. The borrower repays (chance = 1 - p)  -> the bank keeps the interest.
      2. The borrower defaults (chance = p)    -> the bank loses a share of the loan
                                                  (LOSS_FRACTION, e.g. half of it).
    Expected profit = the average of those two outcomes, weighted by their chances.
    A negative number means the bank is expected to LOSE money on this loan.

    interest_earned = loan_amount * (rate / 100) * (term_months / 12)   (simple interest, an approximation)
    loss_on_default = loan_amount * loss_fraction
    expected_profit = (1 - p) * interest_earned - p * loss_on_default

    p is the default probability from the risk model (0 to 1). The interest rate is set by
    the server (get_interest_rate in main.py), never typed by the user.
"""

# The assumed share of the loan lost when a borrower defaults. Change it HERE ONLY.
# It is the same number used as the false-approval cost in the cost framework (see the report).
LOSS_FRACTION = 0.5


def expected_profit(loan_amount, term_months, rate, default_prob, loss_fraction=LOSS_FRACTION):
    """Returns the expected profit in whole rupees, plus the two pieces it is built from."""
    if loan_amount <= 0 or term_months <= 0 or rate < 0:
        raise ValueError("loan_amount and term_months must be positive and rate cannot be negative.")
    if not 0 <= default_prob <= 1:
        raise ValueError("default_prob must be between 0 and 1.")
    if not 0 <= loss_fraction <= 1:
        raise ValueError("loss_fraction must be between 0 and 1.")

    interest_earned = loan_amount * (rate / 100) * (term_months / 12)
    loss_on_default = loan_amount * loss_fraction
    profit = (1 - default_prob) * interest_earned - default_prob * loss_on_default
    return {
        "expected_profit": round(profit),
        "interest_earned": round(interest_earned),
        "loss_on_default": round(loss_on_default),
    }


def break_even_default_prob(loan_amount, term_months, rate, loss_fraction=LOSS_FRACTION):
    """The default chance above which the loan is expected to lose money (profit = 0)."""
    interest = loan_amount * (rate / 100) * (term_months / 12)
    loss = loan_amount * loss_fraction
    return interest / (interest + loss)
