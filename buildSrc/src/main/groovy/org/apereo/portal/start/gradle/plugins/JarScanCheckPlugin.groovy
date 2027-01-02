package org.apereo.portal.start.gradle.plugins

import org.apereo.portal.start.tomcat.JarScanSkips
import org.gradle.api.DefaultTask
import org.gradle.api.Plugin
import org.gradle.api.Project
import org.gradle.api.file.ConfigurableFileCollection
import org.gradle.api.file.FileCollection
import org.gradle.api.file.RegularFileProperty
import org.gradle.api.tasks.InputFile
import org.gradle.api.tasks.InputFiles
import org.gradle.api.tasks.OutputFile
import org.gradle.api.tasks.PathSensitive
import org.gradle.api.tasks.PathSensitivity
import org.gradle.api.tasks.TaskAction
import org.gradle.api.tasks.bundling.War

/**
 * Adds 'jarScanCheck', which fails the build when Tomcat would miss something in the overlay's WAR,
 * because etc/tomcat/conf/catalina.properties, or the copy in the installed Tomcat, skips the jar that
 * holds it (JarScanSkips).  'check' and 'tomcatDeploy' depend on it.
 */
class JarScanCheckPlugin implements Plugin<Project> {
    @Override
    void apply(Project project) {
        def check = project.tasks.register('jarScanCheck', JarScanCheckTask) {
            group = 'Verification'
            description = 'Fails when a jar that Tomcat\'s scan skips has a class, tag library or page for it'
            war.set(project.tasks.named('war', War).flatMap { it.archiveFile })
            catalinaProperties.from(project.rootProject.file('etc/tomcat/conf/catalina.properties'))
            installedProperties.from(project.provider { installedProperties(project) })
            tomcatLibraries.from(project.provider { tomcatLibraries(project) })
            // They write the installed files
            mustRunAfter project.rootProject.tasks.tomcatInstall, project.rootProject.tasks.tomcatConfig
            report.set(project.layout.buildDirectory.file('reports/jar-scan.txt'))
        }
        project.tasks.named('check') { dependsOn check }
        project.tasks.matching { it.name == 'tomcatDeploy' }.configureEach { dependsOn check }
    }

    /** The catalina.properties that Tomcat reads. */
    static File installedProperties(Project project) {
        String serverBase = project.rootProject.ext['buildProperties'].getProperty('server.base')
        return project.rootProject.file("${serverBase}/conf/catalina.properties")
    }

    /** The jars of the installed Tomcat that every webapp sees:  common.loader and shared.loader. */
    static FileCollection tomcatLibraries(Project project) {
        Properties buildProperties = project.rootProject.ext['buildProperties']
        List<String> directories = ['server.home', 'server.base']
                .collect { buildProperties.getProperty(it) }.unique()
                .collectMany { ["${it}/lib".toString(), "${it}/shared/lib".toString()] }
        return project.files(directories.collect { directory ->
            project.fileTree(project.rootProject.file(directory)) { include '*.jar' }
        })
    }
}

abstract class JarScanCheckTask extends DefaultTask {
    @InputFile
    @PathSensitive(PathSensitivity.NONE)
    abstract RegularFileProperty getWar()

    /** The file of the checkout.  An image with the data tools can lack it. */
    @InputFiles
    @PathSensitive(PathSensitivity.NONE)
    abstract ConfigurableFileCollection getCatalinaProperties()

    /** The file of the installed Tomcat, if there is one. */
    @InputFiles
    @PathSensitive(PathSensitivity.NONE)
    abstract ConfigurableFileCollection getInstalledProperties()

    /** The jars of the installed Tomcat, which can have initializers of their own. */
    @InputFiles
    @PathSensitive(PathSensitivity.NAME_ONLY)
    abstract ConfigurableFileCollection getTomcatLibraries()

    @OutputFile
    abstract RegularFileProperty getReport()

    @TaskAction
    void check() {
        File file = war.get().asFile
        JarScanSkips.check(file, catalinaProperties.singleFile, installedProperties.singleFile, tomcatLibraries.files, temporaryDir)
        report.get().asFile.text = "${file.name}:  the jars that Tomcat's scan skips hold nothing it looks for\n"
    }
}
