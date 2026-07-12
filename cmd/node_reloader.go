package cmd

import (
	"context"
	"log"
	"strings"
	"time"

	"github.com/agentserver/agentserver/internal/container"
	"github.com/spf13/cobra"
)

var (
	nodeReloaderCurrentContainer string
	nodeReloaderImage            string
	nodeReloaderVersion          string
	nodeReloaderDelay            time.Duration
)

var nodeReloaderCmd = &cobra.Command{
	Use:    "node-reloader",
	Short:  "Replace the running sandboxnode container with a newly loaded image",
	Hidden: true,
	Run: func(cmd *cobra.Command, args []string) {
		if strings.TrimSpace(nodeReloaderDelay.String()) == "" {
			nodeReloaderDelay = 2 * time.Second
		}
		ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
		defer cancel()
		if err := container.RecreateSandboxNodeContainer(ctx, container.NodeRecreateOptions{
			CurrentContainer: nodeReloaderCurrentContainer,
			Image:            nodeReloaderImage,
			Version:          nodeReloaderVersion,
			Delay:            nodeReloaderDelay,
		}); err != nil {
			log.Fatalf("node reloader failed: %v", err)
		}
		log.Printf("node reloader replaced %s with %s", nodeReloaderCurrentContainer, nodeReloaderImage)
	},
}

func init() {
	nodeReloaderCmd.Flags().StringVar(&nodeReloaderCurrentContainer, "current-container", "", "current sandboxnode container name or id")
	nodeReloaderCmd.Flags().StringVar(&nodeReloaderImage, "image", "agentserver-sandboxnode:latest", "replacement sandboxnode image")
	nodeReloaderCmd.Flags().StringVar(&nodeReloaderVersion, "version", "", "replacement version")
	nodeReloaderCmd.Flags().DurationVar(&nodeReloaderDelay, "delay", 2*time.Second, "delay before replacing the container")
	rootCmd.AddCommand(nodeReloaderCmd)
}
