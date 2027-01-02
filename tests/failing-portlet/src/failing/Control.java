/**
 * Licensed to Apereo under one or more contributor license agreements. See the NOTICE file
 * distributed with this work for additional information regarding copyright ownership. Apereo
 * licenses this file to you under the Apache License, Version 2.0 (the "License"); you may not use
 * this file except in compliance with the License. You may obtain a copy of the License at the
 * following location:
 *
 * <p>http://www.apache.org/licenses/LICENSE-2.0
 *
 * <p>Unless required by applicable law or agreed to in writing, software distributed under the
 * License is distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either
 * express or implied. See the License for the specific language governing permissions and
 * limitations under the License.
 */
package failing;

import java.io.IOException;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.atomic.AtomicInteger;
import javax.portlet.PortletException;

/**
 * What the portlets with a key do, set from outside through control.jsp. A key belongs to one test,
 * so tests that run at the same time don't meet.
 */
public final class Control {

    private static final Map<String, Control> CONTROLS = new ConcurrentHashMap<>();

    /** Kind of request (render, action, event, resource) to what happens then. */
    private final Map<String, String> behaviors = new ConcurrentHashMap<>();

    private final AtomicInteger waiting = new AtomicInteger();
    private volatile CountDownLatch gate = new CountDownLatch(1);

    private Control() {}

    public static Control of(String key) {
        return CONTROLS.computeIfAbsent(key, k -> new Control());
    }

    /** Sets what happens with a kind of request: fine, throw, error, slow or stuck. */
    public void set(String kind, String behavior) {
        behaviors.put(kind, behavior);
    }

    /** Lets everything go on that waits, and all that comes later. */
    public void release() {
        gate.countDown();
    }

    /** How many requests wait in a portlet now. */
    public int getWaiting() {
        return waiting.get();
    }

    void run(String kind) throws PortletException, IOException {
        switch (behaviors.getOrDefault(kind, "fine")) {
            case "fine":
                return;
            case "throw":
                throw new PortletException("Thrown on purpose in " + kind);
            case "error":
                throw new NoClassDefFoundError("Thrown on purpose in " + kind);
            case "slow":
                await(false);
                return;
            case "stuck":
                await(true);
                return;
            default:
                throw new IllegalArgumentException(behaviors.get(kind));
        }
    }

    /** A slow portlet ends with an interrupt. A stuck one ignores it, as some code does. */
    private void await(boolean ignoreInterrupts) throws PortletException {
        waiting.incrementAndGet();
        try {
            while (true) {
                try {
                    gate.await();
                    return;
                } catch (InterruptedException e) {
                    if (!ignoreInterrupts) {
                        throw new PortletException("Interrupted", e);
                    }
                }
            }
        } finally {
            waiting.decrementAndGet();
        }
    }
}
