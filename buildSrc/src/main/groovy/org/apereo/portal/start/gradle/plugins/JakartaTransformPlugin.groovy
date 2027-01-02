package org.apereo.portal.start.gradle.plugins

import org.apereo.portal.start.jakarta.WarTransform
import org.gradle.api.DefaultTask
import org.gradle.api.GradleException
import org.gradle.api.Plugin
import org.gradle.api.Project
import org.gradle.api.file.RegularFileProperty
import org.gradle.api.logging.Logger
import org.gradle.api.provider.Property
import org.gradle.api.services.BuildService
import org.gradle.api.services.BuildServiceParameters
import org.gradle.api.tasks.Input
import org.gradle.api.tasks.InputFile
import org.gradle.api.tasks.Optional
import org.gradle.api.tasks.OutputFile
import org.gradle.api.tasks.PathSensitive
import org.gradle.api.tasks.PathSensitivity
import org.gradle.api.tasks.TaskAction
import org.gradle.api.tasks.bundling.War

/**
 * Adds 'jakartaWar' to an overlay:  it transforms the overlay's WAR from javax to jakarta (ADR 0011)
 * into build/jakarta/<name>.war, which 'tomcatDeploy' deploys, and writes
 * build/reports/jakarta-transform.txt.  overlays/build.gradle applies it for a uPortal that runs on
 * jakarta.servlet (PortalPlatform).
 * The excludes, one jar glob per line with a reason, are in overlays/jakarta-transform-excludes.txt.
 */
class JakartaTransformPlugin implements Plugin<Project> {
    @Override
    void apply(Project project) {
        def slot = oneAtATime(project)
        def task = project.tasks.register('jakartaWar', JakartaWarTask) {
            usesService(slot)
            group = 'Jakarta'
            description = 'Transforms this overlay\'s WAR from javax to jakarta (ADR 0011)'
            war.set(project.tasks.named('war', War).flatMap { it.archiveFile })
            webapp.set(project.name)
            excludes.set(project.rootProject.file('overlays/jakarta-transform-excludes.txt'))
            destination.set(project.layout.buildDirectory.file("jakarta/${project.name}.war"))
            report.set(project.layout.buildDirectory.file('reports/jakarta-transform.txt'))
        }
        project.tasks.named('assemble') { dependsOn task }
        // A portlet's deployed WAR is the Pluto assembler's output.  The overlay's own build file
        // applies the Pluto plugin after overlays/build.gradle applies this one.
        project.plugins.withType(GradlePlutoPlugin).configureEach {
            task.configure {
                dependsOn 'plutoAssemble'
                war.set(project.layout.buildDirectory.file("pluto/${project.name}.war"))
            }
        }
    }

    /**
     * The tool logs through java.util.logging, which the task captures for its report:  one
     * transform at a time, so the captured warnings belong to that WAR.
     */
    static oneAtATime(Project project) {
        project.gradle.sharedServices.registerIfAbsent('jakartaTransform', JakartaTransformSlot) {
            maxParallelUsages = 1
        }
    }
}

/**
 * Adds 'javaxNames' to the uPortal overlay, which isn't transformed:  a site's own class, jar or JSP in
 * it that names javax.servlet passes the build and fails at the first request.  It warns and doesn't
 * fail, because a library can name an API that nothing uses.  The libraries of uPortal's own WAR that
 * do are in overlays/jakarta-transform-excludes.txt.
 */
class JavaxNamesPlugin implements Plugin<Project> {
    @Override
    void apply(Project project) {
        def task = project.tasks.register('javaxNames', JavaxNamesTask) {
            group = 'Jakarta'
            description = 'Lists what in this WAR still names javax.servlet, javax.el or javax.websocket'
            war.set(project.tasks.named('war', War).flatMap { it.archiveFile })
            excludes.set(project.rootProject.file('overlays/jakarta-transform-excludes.txt'))
            report.set(project.layout.buildDirectory.file('reports/javax-names.txt'))
        }
        project.tasks.matching { it.name == 'tomcatDeploy' }.configureEach { dependsOn task }
    }
}

abstract class JavaxNamesTask extends DefaultTask {
    @InputFile
    @PathSensitive(PathSensitivity.NONE)
    abstract RegularFileProperty getWar()

    @InputFile
    @PathSensitive(PathSensitivity.NONE)
    abstract RegularFileProperty getExcludes()

    @OutputFile
    abstract RegularFileProperty getReport()

    @TaskAction
    void list() {
        File file = war.get().asFile
        List<String> found = WarTransform.inspect(file, file, JakartaWarTask.readExcludes(excludes.get().asFile, 'uPortal'))
                .notTransformed().collectMany { archive ->
            archive.leftovers.collect { entry, name -> "${archive.name == '/' ? '' : archive.name + '!/'}${entry}:  ${name}" as String }
        }
        report.get().asFile.text = found.join('\n') + '\n'
        if (found) {
            logger.warn("${file.name}: ${found.size()} file(s) name an API that Tomcat 11 has as jakarta, and will fail " +
                    "when they are used.  Change them to jakarta (UPGRADING-6.0):\n  ${found.take(20).join('\n  ')}\nAll of them:  " +
                    "${report.get().asFile}")
        }
    }
}

abstract class JakartaTransformSlot implements BuildService<BuildServiceParameters.None> {
}

abstract class JakartaWarTask extends DefaultTask {
    @InputFile
    @PathSensitive(PathSensitivity.NONE)
    abstract RegularFileProperty getWar()

    /** The name the excludes file uses for this WAR. */
    @Input
    abstract Property<String> getWebapp()

    @InputFile
    @Optional
    @PathSensitive(PathSensitivity.NONE)
    abstract RegularFileProperty getExcludes()

    @OutputFile
    abstract RegularFileProperty getDestination()

    @OutputFile
    abstract RegularFileProperty getReport()

    @TaskAction
    void transform() {
        transform(logger, webapp.get(), war.get().asFile, destination.get().asFile,
                excludes.getAsFile().getOrNull(), report.get().asFile)
    }

    /** Transforms the WAR and writes the report;  fails, without a WAR, when javax names are left. */
    static void transform(Logger logger, String name, File source, File target, File excludesFile, File out) {
        List<WarTransform.Exclude> list = readExcludes(excludesFile, name)
        WarTransform.Result result
        try {
            result = new WarTransform(list).run(source, target)
        } catch (Exception e) {
            // No half-written or failed WAR next to the good ones in build/jakarta
            target.delete()
            throw e
        }

        out.parentFile.mkdirs()
        out.text = WarTransform.report(name, source, target, result)

        result.unusedExcludes.each { logger.warn("${name}: unused exclude ${it} in ${excludesFile.name}") }
        // Tomcat never loads such a copy, but a file in it can fail the step
        String servletApi = result.archives.values().findAll { it.bundlesTomcatApi && !it.name.contains('/lib-provided/') }
                .collect { it.name }.join(', ')
        if (servletApi) {
            servletApi = "${name}: contains the Servlet, JSP, EL or WebSocket API, which Tomcat provides:  take " +
                    "${servletApi} out of the WAR"
            logger.warn(servletApi)
        }
        def failed = result.notTransformed()
        if (failed) {
            target.delete()
            throw new GradleException("${name}: ${failed.size()} archive(s) still use javax names that Tomcat 11 " +
                    "and 11 no longer provide after the transform:\n  " +
                    failed.collect { "${it.name} (${it.leftovers.size()} entries, such as ${it.leftovers.keySet().first()})" }.join('\n  ') +
                    "\nFind out why in the report, and fix the WAR, or exclude the jar with a reason.  " +
                    "${target.name} was not written.  Report:  ${out}" +
                    (servletApi ? "\n${servletApi}" : ''))
        }
        if (result.needsJsr250Api()) {
            logger.warn("${name}: uses javax.annotation without packaging the API, which Tomcat 11 doesn't provide;  see ${out}")
        }
        logger.lifecycle("${name}: transformed to ${target}, report ${out}")
    }

    /**
     * Lines 'webapp | jar glob | reason'.  'webapp' is a glob on the overlay's name, or on the WAR's
     * file name without '.war' for jakartaTransformWar;  the jar glob takes '*' and '?' and matches
     * the jar's file name, as the tool's own -exclude does.
     */
    static List<WarTransform.Exclude> readExcludes(File file, String webapp) {
        List<WarTransform.Exclude> out = []
        if (file == null || !file.exists()) {
            return out
        }
        file.readLines('UTF-8').eachWithIndex { String line, int i ->
            String t = line.trim()
            if (!t || t.startsWith('#')) {
                return
            }
            String[] f = t.split('\\|', 3)
            if (f.length != 3 || !f[2].trim()) {
                throw new GradleException("${file}:${i + 1}: expected 'webapp | jar glob | reason' with a reason")
            }
            if (WarTransform.glob(f[0].trim()).matcher(webapp).matches()) {
                out << new WarTransform.Exclude(f[1].trim(), f[2].trim())
            }
        }
        out
    }
}
