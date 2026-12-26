package org.apereo.portal.start.gradle.plugins

import org.apereo.portal.start.tomcat.JarScanSkips
import org.gradle.api.DefaultTask
import org.gradle.api.GradleException
import org.gradle.api.Plugin
import org.gradle.api.Project
import org.gradle.api.file.RegularFileProperty
import org.gradle.api.tasks.InputFile
import org.gradle.api.tasks.OutputFile
import org.gradle.api.tasks.PathSensitive
import org.gradle.api.tasks.PathSensitivity
import org.gradle.api.tasks.TaskAction
import org.gradle.api.tasks.bundling.War

/**
 * Adds 'jarScanCheck', which fails the build when Tomcat would miss something in the overlay's WAR,
 * because etc/tomcat/conf/catalina.properties skips the jar that holds it (JarScanSkips).  'check'
 * and 'tomcatDeploy' depend on it.
 */
class JarScanCheckPlugin implements Plugin<Project> {
    @Override
    void apply(Project project) {
        def check = project.tasks.register('jarScanCheck', JarScanCheckTask) {
            group = 'Verification'
            description = 'Fails when a jar that Tomcat\'s scan skips holds something the scan looks for'
            war.set(project.tasks.named('war', War).flatMap { it.archiveFile })
            catalinaProperties.set(project.rootProject.file('etc/tomcat/conf/catalina.properties'))
            report.set(project.layout.buildDirectory.file('reports/jar-scan.txt'))
        }
        project.tasks.named('check') { dependsOn check }
        project.tasks.matching { it.name == 'tomcatDeploy' }.configureEach { dependsOn check }
    }
}

abstract class JarScanCheckTask extends DefaultTask {
    @InputFile
    @PathSensitive(PathSensitivity.NONE)
    abstract RegularFileProperty getWar()

    @InputFile
    @PathSensitive(PathSensitivity.NONE)
    abstract RegularFileProperty getCatalinaProperties()

    @OutputFile
    abstract RegularFileProperty getReport()

    @TaskAction
    void check() {
        File file = war.get().asFile
        List<String> problems = JarScanSkips.read(catalinaProperties.get().asFile).problems(file)
        if (problems) {
            throw new GradleException("Tomcat would miss these in ${file.name}, because jarsToSkip in " +
                    "etc/tomcat/conf/catalina.properties names their jars.  Add each jar to jarsToScan there:\n  " +
                    problems.join('\n  '))
        }
        report.get().asFile.text = "${file.name}:  the jars that Tomcat's scan skips hold nothing it looks for\n"
    }
}
