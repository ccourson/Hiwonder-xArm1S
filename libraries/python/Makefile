PYTHON ?= python3

.PHONY: init install test check

init: install

install:
	$(PYTHON) -m pip install -e .

test:
	$(PYTHON) -m unittest discover -s tests -v

check:
	$(PYTHON) -m pip check
