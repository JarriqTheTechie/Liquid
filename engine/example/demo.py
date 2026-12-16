"""Launch with python -m engine.example.demo from the project root."""

import engine


def main() -> None:
    engine.run(title="Liquid | Engine demo")


if __name__ == "__main__":
    try:
        main()
    except RuntimeError as error:
        raise SystemExit(str(error)) from error
