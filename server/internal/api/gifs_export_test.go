package api

// SetGIPHYBase points GIF search at a stand-in server.
func SetGIPHYBase(u string) (restore func()) {
	old := giphyBase
	giphyBase = u
	return func() { giphyBase = old }
}
