package org.apache.catalina.startup;

import java.io.IOException;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;

/**
 * Stands in for Tomcat in TomcatProcessTest, with the name of its main class. Like Tomcat, it
 * listens for the stop command only when it has started. Arguments: the port for the command, how
 * many milliseconds the start takes, and how many the stop takes.
 */
public final class Bootstrap {

    private Bootstrap() {}

    public static void main(String[] args) throws IOException, InterruptedException {
        System.out.println("starting");
        Thread.sleep(Long.parseLong(args[1]));
        try (ServerSocket server =
                new ServerSocket(Integer.parseInt(args[0]), 1, InetAddress.getByName("localhost"))) {
            // Ends by itself, should the test fail to end it
            server.setSoTimeout(60_000);
            try (Socket socket = server.accept()) {
                final byte[] command = socket.getInputStream().readAllBytes();
                if (!"SHUTDOWN".equals(new String(command, StandardCharsets.UTF_8))) {
                    System.exit(2);
                }
            }
        }
        Thread.sleep(Long.parseLong(args[2]));
    }
}
