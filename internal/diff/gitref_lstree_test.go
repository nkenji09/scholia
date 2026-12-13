package diff

import (
	"reflect"
	"testing"
)

// parseLsTree が、path の並びを `--name-only` のときと同じ文字列で返し、
// blob の行だけに blob ID を結ぶことを、入力と出力の対で確かめる。
func TestParseLsTree(t *testing.T) {
	out := "100644 blob 1111111111111111111111111111111111111111\t.scholia/vocab/a.json\n" +
		// core.quotePath で引用された非 ASCII の path は、引用されたまま返す
		"100644 blob 2222222222222222222222222222222222222222\t\".scholia/tags/\\343\\201\\202.json\"\n" +
		// gitlink（blob でないもの）は path の並びには入るが blob ID は結ばない
		"160000 commit 3333333333333333333333333333333333333333\t.scholia/sub\n" +
		// symlink は blob として返る
		"120000 blob 4444444444444444444444444444444444444444\t.scholia/decisions/link.json\n" +
		"\n"

	paths, oids := parseLsTree(out)

	wantPaths := []string{
		".scholia/vocab/a.json",
		"\".scholia/tags/\\343\\201\\202.json\"",
		".scholia/sub",
		".scholia/decisions/link.json",
	}
	if !reflect.DeepEqual(paths, wantPaths) {
		t.Errorf("paths = %q, want %q", paths, wantPaths)
	}
	wantOIDs := map[string]string{
		".scholia/vocab/a.json":                  "1111111111111111111111111111111111111111",
		"\".scholia/tags/\\343\\201\\202.json\"": "2222222222222222222222222222222222222222",
		".scholia/decisions/link.json":           "4444444444444444444444444444444444444444",
	}
	if !reflect.DeepEqual(oids, wantOIDs) {
		t.Errorf("oids = %v, want %v", oids, wantOIDs)
	}
}
