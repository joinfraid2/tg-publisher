package main

import (
	"archive/zip"
	"bytes"
	_ "embed"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
	"unsafe"
)

//go:embed payload.zip
var payload []byte

func main() {
	if err := run(); err != nil {
		showError(err)
	}
}

func run() error {
	location, err := dataDirectory()
	if err != nil {
		return err
	}
	if err := os.MkdirAll(location, 0700); err != nil {
		return err
	}
	temp, err := os.MkdirTemp("", "TG-Publisher-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(temp)
	if err := extract(temp); err != nil {
		return err
	}

	python := filepath.Join(temp, "python", "python.exe")
	script := filepath.Join(temp, "app", "main.py")
	cmd := exec.Command(python, "-E", "-s", "-B", script)
	cmd.Dir = filepath.Dir(script)
	cmd.Env = append(os.Environ(), "TGP_DATA_DIR="+location)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: 0x08000000}
	output, err := cmd.CombinedOutput()
	if err != nil {
		if len(output) > 0 {
			log := filepath.Join(location, "startup-error.txt")
			if os.WriteFile(log, output, 0600) == nil {
				return fmt.Errorf("%w\n\nЖурнал ошибки: %s", err, log)
			}
		}
		return err
	}
	return nil
}

func dataDirectory() (string, error) {
	exe, err := os.Executable()
	if err != nil {
		return "", err
	}
	adjacent := filepath.Join(filepath.Dir(exe), "data")
	if info, err := os.Stat(adjacent); err == nil && info.IsDir() {
		return adjacent, nil
	}
	local := os.Getenv("LOCALAPPDATA")
	if local == "" {
		local, err = os.UserConfigDir()
		if err != nil {
			return "", err
		}
	}
	return filepath.Join(local, "TG Publisher", "data"), nil
}

func extract(destination string) error {
	archive, err := zip.NewReader(bytes.NewReader(payload), int64(len(payload)))
	if err != nil {
		return err
	}
	for _, member := range archive.File {
		name := filepath.FromSlash(member.Name)
		if !filepath.IsLocal(name) || !member.Mode().IsRegular() {
			return errors.New("Недопустимый путь во встроенном архиве")
		}
		if err := extractFile(member, filepath.Join(destination, name)); err != nil {
			return err
		}
	}
	return nil
}

func extractFile(member *zip.File, target string) error {
	if err := os.MkdirAll(filepath.Dir(target), 0700); err != nil {
		return err
	}
	input, err := member.Open()
	if err != nil {
		return err
	}
	defer input.Close()
	output, err := os.OpenFile(target, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	_, copyErr := io.Copy(output, input)
	closeErr := output.Close()
	return errors.Join(copyErr, closeErr)
}

func showError(err error) {
	title, _ := syscall.UTF16PtrFromString("TG Publisher")
	message, conversionErr := syscall.UTF16PtrFromString("Не удалось запустить приложение.\n\n" + err.Error())
	if conversionErr != nil {
		return
	}
	user32 := syscall.NewLazyDLL("user32.dll")
	messageBox := user32.NewProc("MessageBoxW")
	messageBox.Call(0, uintptr(unsafe.Pointer(message)), uintptr(unsafe.Pointer(title)), 0x10)
}
