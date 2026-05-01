package browser

import "testing"

func TestDevtoolsListURL(t *testing.T) {
	cases := []struct {
		name string
		in   string
		want string
	}{
		{name: "http port", in: "http://127.0.0.1:9222/", want: "http://127.0.0.1:9222/json/list"},
		{name: "browser websocket", in: "ws://127.0.0.1:9222/devtools/browser/abc", want: "http://127.0.0.1:9222/json/list"},
	}
	for _, tt := range cases {
		t.Run(tt.name, func(t *testing.T) {
			got, err := devtoolsListURL(tt.in)
			if err != nil {
				t.Fatal(err)
			}
			if got != tt.want {
				t.Fatalf("devtoolsListURL() = %q, want %q", got, tt.want)
			}
		})
	}
}
