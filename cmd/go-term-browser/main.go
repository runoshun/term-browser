package main

import (
	"os"

	"term-browser/internal/gotermbrowser/cli"
)

func main() {
	if err := cli.Run(os.Args[1:], os.Stdout, os.Stderr); err != nil {
		_, _ = os.Stderr.WriteString("go-term-browser: " + err.Error() + "\n")
		os.Exit(1)
	}
}
